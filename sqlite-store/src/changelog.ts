import { quoteIdent } from "./schema.js";
import { transaction } from "./transaction.js";
import type { SqliteHandle } from "./types.js";

/**
 * An undo log kept by the database itself. Every insert, update and delete on the tables you name is
 * written, row by row with its before and after, into a change log while `record()` runs, grouped
 * into one batch per user action; `undo(batch)` puts those rows back as they were, as a new batch of
 * its own (so an undo can be undone). Rows deleted by a foreign key's ON DELETE CASCADE are logged
 * too, since SQLite fires triggers for them.
 *
 * The triggers are TEMP triggers on this connection, made from each table's columns when
 * `changeLog()` runs, so call it after your migrations, and again on a new connection. Writes made
 * outside `record()` (migrations, imports, another process) are not logged. Values go through JSON,
 * so BLOB columns are not supported.
 */
export interface ChangeLogOptions {
  /** The tables to log. Each needs a primary key or a rowid. */
  tables: readonly string[];
  /** The log's table names. Default `change_log` and `change_batches`. */
  logTable?: string;
  batchTable?: string;
}

export interface ChangeBatch {
  id: number;
  label: string;
  /** ISO time the batch was recorded. */
  at: string;
  /** How many rows it changed. */
  changes: number;
  /** The batch this one undid, or null. */
  undoes: number | null;
  /** The batch that undid this one, or null. */
  undoneBy: number | null;
}

export interface ChangeLog {
  /**
   * Runs `fn` in a transaction as one batch and returns what it returned with the batch's id, or null
   * for a batch that changed nothing (which is not kept). A `record()` inside another joins its batch.
   */
  record<T>(label: string, fn: () => T): { result: T; batch: number | null };
  /**
   * Puts back every row the batch changed, as a new batch (returned) labelled "Undo: …". Throws a
   * ChangeConflictError, changing nothing, when a row has changed since the batch, unless `force`.
   */
  undo(batch: number, options?: { force?: boolean; label?: string }): number;
  /** The latest batches, newest first. */
  list(limit?: number): ChangeBatch[];
  get(batch: number): ChangeBatch | null;
  /** Deletes batches recorded before `before` (an ISO time). Returns how many went. */
  prune(before: string): number;
}

export class ChangeConflictError extends Error {
  constructor(
    readonly batch: number,
    readonly rows: { table: string; key: unknown[] }[],
  ) {
    super(rows.length ? `${rows.length === 1 ? "A row" : `${rows.length} rows`} changed since then, so it can't be undone.` : "That was already undone.");
    this.name = "ChangeConflictError";
  }
}

interface TableInfo {
  name: string;
  cols: string[];
  /** The primary key's columns, or ["rowid"]. */
  pk: string[];
  rowid: boolean;
}

interface LogRow {
  id: number;
  tbl: string;
  op: "insert" | "update" | "delete";
  pk: string;
  before: string | null;
  after: string | null;
}

const CTX = "store_change_ctx";

function tableInfo(db: SqliteHandle, table: string): TableInfo {
  const info = db.prepare(`PRAGMA table_info(${quoteIdent(table)})`).all() as { name: string; pk: number }[];
  if (!info.length) throw new Error(`changeLog: no table ${table}`);
  const pk = info
    .filter((c) => c.pk > 0)
    .sort((a, b) => a.pk - b.pk)
    .map((c) => c.name);
  return { name: table, cols: info.map((c) => c.name), pk: pk.length ? pk : ["rowid"], rowid: !pk.length };
}

const jsonObject = (cols: string[], ref: string): string => `json_object(${cols.map((c) => `'${c.replace(/'/g, "''")}', ${ref}.${quoteIdent(c)}`).join(", ")})`;
const jsonArray = (cols: string[], ref: string): string => `json_array(${cols.map((c) => `${ref}.${c === "rowid" ? "rowid" : quoteIdent(c)}`).join(", ")})`;

export function changeLog(db: SqliteHandle, options: ChangeLogOptions): ChangeLog {
  const logTable = quoteIdent(options.logTable ?? "change_log");
  const batchTable = quoteIdent(options.batchTable ?? "change_batches");
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${batchTable} (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      label TEXT NOT NULL DEFAULT '',
      at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      undoes INTEGER,
      undone_by INTEGER
    );
    CREATE TABLE IF NOT EXISTS ${logTable} (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch INTEGER NOT NULL REFERENCES ${batchTable}(id) ON DELETE CASCADE,
      tbl TEXT NOT NULL,
      op TEXT NOT NULL,
      pk TEXT NOT NULL,
      before TEXT,
      after TEXT
    );
    CREATE INDEX IF NOT EXISTS ${quoteIdent(`${options.logTable ?? "change_log"}_batch`)} ON ${logTable}(batch);
    CREATE TEMP TABLE IF NOT EXISTS store_change_ctx (batch INTEGER);
  `);
  const tables = new Map(options.tables.map((t) => [t, tableInfo(db, t)]));
  for (const t of tables.values()) {
    const base = `store_change_log_${t.name.replace(/\W/g, "_")}`;
    const cols = t.rowid ? ["rowid", ...t.cols] : t.cols;
    const obj = (ref: string) => jsonObject(cols, ref);
    const ins = (op: string, pk: string, before: string, after: string) =>
      `INSERT INTO ${logTable} (batch, tbl, op, pk, before, after) SELECT batch, '${t.name.replace(/'/g, "''")}', '${op}', ${pk}, ${before}, ${after} FROM ${CTX} WHERE batch IS NOT NULL;`;
    db.exec(`
      DROP TRIGGER IF EXISTS temp.${base}_i;
      DROP TRIGGER IF EXISTS temp.${base}_u;
      DROP TRIGGER IF EXISTS temp.${base}_d;
      CREATE TEMP TRIGGER ${base}_i AFTER INSERT ON main.${quoteIdent(t.name)} BEGIN ${ins("insert", jsonArray(t.pk, "new"), "NULL", obj("new"))} END;
      CREATE TEMP TRIGGER ${base}_u AFTER UPDATE ON main.${quoteIdent(t.name)} WHEN ${obj("old")} IS NOT ${obj("new")} BEGIN ${ins("update", jsonArray(t.pk, "new"), obj("old"), obj("new"))} END;
      CREATE TEMP TRIGGER ${base}_d AFTER DELETE ON main.${quoteIdent(t.name)} BEGIN ${ins("delete", jsonArray(t.pk, "old"), obj("old"), "NULL")} END;
    `);
  }

  const ctxGet = db.prepare(`SELECT batch FROM ${CTX}`);
  const current = (): number | null => ((ctxGet.get() as { batch: number | null } | undefined)?.batch ?? null);
  const setCtx = (batch: number | null) => {
    db.exec(`DELETE FROM ${CTX}`);
    if (batch != null) db.prepare(`INSERT INTO ${CTX} (batch) VALUES (?)`).run(batch);
  };

  const where = (t: TableInfo) => t.pk.map((c, i) => `${c === "rowid" ? "rowid" : quoteIdent(c)} = json_extract(?, '$[${i}]')`).join(" AND ");
  const rowNow = (t: TableInfo, pk: string): string | null => {
    const cols = t.rowid ? ["rowid", ...t.cols] : t.cols;
    const r = db.prepare(`SELECT ${jsonObject(cols, quoteIdent(t.name))} AS j FROM ${quoteIdent(t.name)} WHERE ${where(t)}`).get(...t.pk.map(() => pk)) as { j: string } | undefined;
    return r?.j ?? null;
  };
  const keyOf = (j: string, t: TableInfo): string => JSON.stringify(t.pk.map((c) => (JSON.parse(j) as Record<string, unknown>)[c]));

  const batchRow = (r: Record<string, unknown>): ChangeBatch => ({
    id: Number(r.id),
    label: String(r.label),
    at: String(r.at),
    changes: Number(r.changes ?? 0),
    undoes: r.undoes == null ? null : Number(r.undoes),
    undoneBy: r.undone_by == null ? null : Number(r.undone_by),
  });
  const SELECT_BATCH = `SELECT b.id, b.label, b.at, b.undoes, b.undone_by, (SELECT count(*) FROM ${logTable} l WHERE l.batch = b.id) AS changes FROM ${batchTable} b`;

  const log: ChangeLog = {
    record(label, fn) {
      const outer = current();
      if (outer != null) return { result: fn(), batch: outer };
      return transaction(db, () => {
        const batch = Number(db.prepare(`INSERT INTO ${batchTable} (label) VALUES (?)`).run(label).lastInsertRowid);
        setCtx(batch);
        let result: ReturnType<typeof fn>;
        try {
          result = fn();
        } finally {
          setCtx(null);
        }
        const n = Number((db.prepare(`SELECT count(*) AS n FROM ${logTable} WHERE batch = ?`).get(batch) as { n: number }).n);
        if (!n) db.prepare(`DELETE FROM ${batchTable} WHERE id = ?`).run(batch);
        return { result, batch: n ? batch : null };
      });
    },

    undo(batch, opts = {}) {
      return transaction(db, () => {
        const b = log.get(batch);
        if (!b) throw new Error(`No change ${batch} to undo.`);
        if (b.undoneBy != null) throw new ChangeConflictError(batch, []);
        const rows = (db.prepare(`SELECT id, tbl, op, pk, before, after FROM ${logTable} WHERE batch = ? ORDER BY id`).all(batch) as LogRow[]).map((r) => ({ ...r }));
        // Each row's state once the batch was done: the last change to it. A row that differs now was changed since.
        const last = new Map<string, LogRow>();
        for (const r of rows) {
          const t = tables.get(r.tbl);
          if (!t) throw new Error(`changeLog: ${r.tbl} is not logged on this connection`);
          last.set(`${r.tbl}|${r.after ? keyOf(r.after, t) : r.pk}`, r);
        }
        if (!opts.force) {
          const conflicts: { table: string; key: unknown[] }[] = [];
          for (const r of last.values()) {
            const t = tables.get(r.tbl)!;
            const key = r.after ? keyOf(r.after, t) : r.pk;
            if (rowNow(t, key) !== r.after) conflicts.push({ table: r.tbl, key: JSON.parse(key) as unknown[] });
          }
          if (conflicts.length) throw new ChangeConflictError(batch, conflicts);
        }
        const label = opts.label ?? `Undo: ${b.label}`;
        const { batch: undone } = log.record(label, () => {
          // A child row may come back before its parent: the keys are checked at the end.
          db.exec("PRAGMA defer_foreign_keys = ON");
          for (const r of [...rows].reverse()) {
            const t = tables.get(r.tbl)!;
            const cols = t.rowid ? ["rowid", ...t.cols] : t.cols;
            const col = (c: string) => (c === "rowid" ? "rowid" : quoteIdent(c));
            const val = (c: string) => `json_extract(?, '$."${c.replace(/'/g, "''")}"')`;
            const name = quoteIdent(t.name);
            if (r.op === "insert") {
              db.prepare(`DELETE FROM ${name} WHERE ${where(t)}`).run(...t.pk.map(() => keyOf(r.after!, t)));
            } else if (r.op === "delete") {
              db.prepare(`INSERT INTO ${name} (${cols.map(col).join(", ")}) SELECT ${cols.map(val).join(", ")}`).run(...cols.map(() => r.before));
            } else {
              const keyWhere = t.pk.map((c, i) => `${col(c)} = json_extract(?, '$[${i}]')`).join(" AND ");
              db.prepare(`UPDATE ${name} SET ${cols.map((c) => `${col(c)} = ${val(c)}`).join(", ")} WHERE ${keyWhere}`).run(...cols.map(() => r.before), ...t.pk.map(() => keyOf(r.after!, t)));
            }
          }
        });
        const id = undone ?? Number(db.prepare(`INSERT INTO ${batchTable} (label) VALUES (?)`).run(label).lastInsertRowid);
        db.prepare(`UPDATE ${batchTable} SET undoes = ? WHERE id = ?`).run(batch, id);
        db.prepare(`UPDATE ${batchTable} SET undone_by = ? WHERE id = ?`).run(id, batch);
        return id;
      });
    },

    list(limit = 50) {
      return (db.prepare(`${SELECT_BATCH} ORDER BY b.id DESC LIMIT ?`).all(limit) as Record<string, unknown>[]).map(batchRow);
    },

    get(batch) {
      const r = db.prepare(`${SELECT_BATCH} WHERE b.id = ?`).get(batch) as Record<string, unknown> | undefined;
      return r ? batchRow(r) : null;
    },

    prune(before) {
      return transaction(db, () => {
        db.prepare(`DELETE FROM ${logTable} WHERE batch IN (SELECT id FROM ${batchTable} WHERE at < ?)`).run(before);
        return Number(db.prepare(`DELETE FROM ${batchTable} WHERE at < ?`).run(before).changes);
      });
    },
  };
  return log;
}
