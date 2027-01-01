// Small readers shared by people.ts and photos.ts.

import { hasColumn, type SqliteHandle } from "@btkulka/sqlite-store";

export const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
export const num = (v: unknown): number => (typeof v === "number" ? v : typeof v === "bigint" ? Number(v) : 0);
/** `column AS alias` when the table has it, else `NULL AS alias`. */
export const col = (db: SqliteHandle, table: string, column: string, alias: string, prefix = ""): string => `${hasColumn(db, table, column) ? prefix + column : "NULL"} AS ${alias}`;
/** The first of the names the table has. */
export const firstColumn = (db: SqliteHandle, table: string, ...names: string[]): string | undefined => names.find((c) => hasColumn(db, table, c));
/** Core Data's dates are seconds since 2001-01-01 UTC. */
export const appleMs = (v: unknown): number | undefined => (typeof v === "number" || typeof v === "bigint" ? Math.round((Number(v) + 978307200) * 1000) : undefined);
