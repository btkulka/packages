// Auto-tagging: a small Claude model looks at each new item (the picture itself, or its thumbnail for a big
// picture, a video or a 3D model) and gives it tags from the library's own words and a one-line caption. Runs
// through the claude CLI (`claude -p`, Ben's subscription) with only the Read tool and a short system prompt,
// several items to a call, so a call costs little more than one item would.
//
// What it did is kept in its own table, `autotag` (made here, outside the migrations, so an older copy of this
// package opening the file never meets it): an item with a row is done and isn't sent again unless asked.
import { existsSync, mkdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseJsonLoose, runClaude } from "@btkulka/llm-kit";
import type { Library } from "./library.js";
import { STARRED, PICKED } from "./library.js";
import { thumbFile, THUMB_PX } from "./thumbs.js";
import { videoFrame } from "./video.js";
import type { ImageRow } from "./types.js";

/** Haiku: looking at a picture and naming what's in it is its kind of job. */
export const AUTOTAG_MODEL = "haiku";

export interface AutoTagOptions {
  /** These items (front runners of their stacks are used). Otherwise the newest not yet tagged. */
  ids?: number[];
  /** Only items added since this ISO time (the background run's "new ones only"). */
  since?: string;
  /** Items to tag in this run. Default 24. */
  limit?: number;
  /** Items sent to Claude at once. Default 8. */
  batch?: number;
  /** Tag items that were already auto-tagged (with `ids`). */
  again?: boolean;
  /** Where thumbnails are cached. Default `<library folder>/thumbs`. */
  thumbDir?: string;
  model?: string;
  /** Look and report, change nothing. */
  dryRun?: boolean;
  signal?: AbortSignal;
  /** After each batch: what it did. */
  onBatch?: (done: AutoTagItem[]) => void;
  /** Stands in for the claude call (tests): the prompt in, the reply's text out. */
  ask?: (prompt: string, system: string) => Promise<string>;
}

export interface AutoTagItem {
  id: number;
  name: string;
  tags: string[];
  caption: string;
  /** Other members of its stack that got the same tags. */
  stack?: number[];
}

export interface AutoTagResult {
  tagged: AutoTagItem[];
  /** Items that had nothing to look at yet (a 3D model whose thumbnail the page hasn't drawn). */
  unseen: number;
  /** Items still waiting after this run. */
  left: number;
  failed?: string;
}

const SYSTEM =
  "You tag pictures for a personal media library. Use the Read tool to look at each file you are given, then answer in JSON only, with no prose and no code fences.";

/** Tags that mean something to Ben, not about what's in the picture: never suggested. */
const RESERVED = new Set([STARRED, PICKED, "square", "vertical", "wide", "still", "crop"]);
/** Pictures Claude can read straight from disk, if not too large. */
const READABLE = new Set(["png", "jpg", "jpeg", "webp", "gif"]);
const READ_MAX = 3_500_000;

function ensureTable(lib: Library) {
  lib.db.exec(`CREATE TABLE IF NOT EXISTS autotag (
    image_id INTEGER PRIMARY KEY REFERENCES images(id) ON DELETE CASCADE,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    model TEXT NOT NULL,
    tags TEXT NOT NULL DEFAULT '[]',
    caption TEXT NOT NULL DEFAULT ''
  )`);
}

/** Items not auto-tagged yet: how many, overall or since a time. */
export function autoTagPending(lib: Library, since?: string): number {
  ensureTable(lib);
  const r = lib.db
    .prepare(`SELECT count(*) n FROM images i WHERE ${PENDING} ${since ? "AND i.added_at >= ?" : ""}`)
    .get(...(since ? [since] : [])) as { n: number };
  return r.n;
}

const PENDING = "i.missing = 0 AND (i.stack_id IS NULL OR i.stack_pos = 0) AND NOT EXISTS (SELECT 1 FROM autotag a WHERE a.image_id = i.id)";

/** The file Claude looks at for an item: the picture, else its cached thumbnail (a video's made if needed). */
async function viewOf(r: ImageRow, thumbDir: string): Promise<string | undefined> {
  if (r.kind === "image" && READABLE.has(r.ext.toLowerCase()) && r.bytes > 0 && r.bytes <= READ_MAX) return r.path;
  const thumb = thumbFile(thumbDir, r.id, r.mtime, THUMB_PX);
  if (existsSync(thumb) && statSync(thumb).size > 0) return thumb;
  if (r.kind === "video") return (await videoFrame(r.path, thumb, THUMB_PX, r.video?.duration).catch(() => false)) ? thumb : undefined;
  return undefined;
}

function vocabulary(lib: Library, n = 150): string[] {
  return (
    lib.db
      .prepare("SELECT t.name FROM tags t JOIN image_tags it ON it.tag_id = t.id GROUP BY t.id ORDER BY count(*) DESC LIMIT ?")
      .all(n) as { name: string }[]
  )
    .map((r) => r.name)
    .filter((t) => !RESERVED.has(t.toLowerCase()));
}

function promptFor(items: { row: ImageRow; file: string }[], words: string[]): string {
  const lines = items.map(({ row, file }) => {
    const facts = [`id ${row.id}`, row.kind, `file "${row.name}"`, `folder "${row.folder}"`];
    if (row.kind !== "image") facts.push("(the picture is its thumbnail)");
    if (row.prompt) facts.push(`made from the prompt: "${row.prompt.replace(/\s+/g, " ").slice(0, 300)}"`);
    if (row.tags.length) facts.push(`already tagged: ${row.tags.join(", ")}`);
    return `- ${facts.join("; ")}\n  look at: ${file}`;
  });
  return [
    "Tag each of these library items. Read every file listed, then for each item give:",
    "- tags: 3 to 8 short lowercase tags for what is in it and its look (subject, objects, style, colours, mood, setting). When one of the library's own tags below really describes it, use that spelling; otherwise write your own. Only tag what you can see: a plain black background is not night, a screenshot of an app is not album art. Never tag its shape or format (square, vertical, wide, still, crop): the library knows those. Don't repeat the item's existing tags, and never use starred or picked.",
    "- caption: one plain sentence, at most 20 words, saying what it shows.",
    "",
    `The library's tags, most used first: ${words.join(", ")}`,
    "",
    "Items:",
    ...lines,
    "",
    'Answer with JSON only: {"items":[{"id":12,"tags":["..."],"caption":"..."}]}',
  ].join("\n");
}

const cleanTag = (t: unknown) =>
  String(t ?? "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^[#\s]+|[\s.,;]+$/g, "")
    .slice(0, 40);

/**
 * Tags items with Claude: the newest not yet tagged (or `ids`), `limit` of them, `batch` to a call. Adds the
 * tags to the item and the rest of its stack, writes the caption as its note when the note is empty, and records
 * it in `autotag`. A failed call stops the run and is reported in `failed`; what was done before it stays done.
 */
export async function autoTag(lib: Library, o: AutoTagOptions = {}): Promise<AutoTagResult> {
  ensureTable(lib);
  const limit = Math.max(1, Math.min(o.limit ?? 24, 500));
  const batchSize = Math.max(1, Math.min(o.batch ?? 8, 12));
  const model = o.model ?? AUTOTAG_MODEL;
  const thumbDir = o.thumbDir ?? join(lib.dbPath, "..", "thumbs");

  // Candidates, newest first: more than we need, since some may have nothing to look at yet.
  let ids: number[];
  if (o.ids?.length) {
    const fronts = new Set<number>();
    for (const id of o.ids) {
      const r = lib.find(id);
      if (r && !r.missing) fronts.add(r.stack?.ids[0] ?? r.id);
    }
    ids = [...fronts];
    if (!o.again) {
      const done = new Set((lib.db.prepare("SELECT image_id FROM autotag").all() as { image_id: number }[]).map((r) => r.image_id));
      ids = ids.filter((id) => !done.has(id));
    }
  } else {
    ids = (
      lib.db
        .prepare(`SELECT i.id FROM images i WHERE ${PENDING} ${o.since ? "AND i.added_at >= ?" : ""} ORDER BY i.added_at DESC, i.id DESC LIMIT ?`)
        .all(...(o.since ? [o.since, limit * 4] : [limit * 4])) as { id: number }[]
    ).map((r) => r.id);
  }

  const todo: { row: ImageRow; file: string }[] = [];
  let unseen = 0;
  for (const id of ids) {
    if (todo.length >= limit) break;
    const row = lib.find(id);
    if (!row) continue;
    const file = await viewOf(row, thumbDir);
    if (file) todo.push({ row, file });
    else unseen++;
  }

  const words = vocabulary(lib);
  const ask =
    o.ask ??
    (async (prompt: string, system: string) => {
      const cwd = join(tmpdir(), "image-library-autotag");
      mkdirSync(cwd, { recursive: true });
      const r = await runClaude({
        prompt,
        systemPrompt: system,
        model,
        outputFormat: "json",
        tools: ["Read"],
        allowedTools: ["Read"],
        disableSlashCommands: true,
        noSessionPersistence: true,
        // No MCP servers, and no user or project CLAUDE.md: just the pictures.
        extraArgs: ["--strict-mcp-config", "--setting-sources", "project"],
        cwd,
        timeoutMs: 180_000,
        signal: o.signal,
      });
      return r.text;
    });

  const tagged: AutoTagItem[] = [];
  let failed: string | undefined;
  const record = lib.db.prepare("INSERT OR REPLACE INTO autotag (image_id, model, tags, caption) VALUES (?, ?, ?, ?)");
  for (let i = 0; i < todo.length; i += batchSize) {
    if (o.signal?.aborted) break;
    const batch = todo.slice(i, i + batchSize);
    let answer: { items?: { id?: unknown; tags?: unknown; caption?: unknown }[] };
    try {
      answer = parseJsonLoose(await ask(promptFor(batch, words), SYSTEM), "object");
    } catch (e) {
      failed = (e as Error).message;
      break;
    }
    const done: AutoTagItem[] = [];
    for (const it of answer.items ?? []) {
      const one = batch.find((b) => b.row.id === Number(it.id));
      if (!one) continue;
      const have = new Set(one.row.tags.map((t) => t.toLowerCase()));
      const tags = [...new Set((Array.isArray(it.tags) ? it.tags : []).map(cleanTag))].filter((t) => t && !RESERVED.has(t) && !have.has(t)).slice(0, 8);
      const caption = String(it.caption ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
      const members = one.row.stack?.ids ?? [one.row.id];
      if (!o.dryRun) {
        if (tags.length) lib.tagImages(members, tags);
        const noteOf = lib.db.prepare("SELECT note FROM images WHERE id = ?");
        for (const m of members) {
          if (caption && !(noteOf.get(m) as { note: string } | undefined)?.note) lib.setNote(m, caption);
          record.run(m, model, JSON.stringify(tags), caption);
        }
      }
      done.push({ id: one.row.id, name: one.row.name, tags, caption, ...(members.length > 1 ? { stack: members.filter((m) => m !== one.row.id) } : {}) });
    }
    tagged.push(...done);
    o.onBatch?.(done);
  }

  return { tagged, unseen, left: autoTagPending(lib, o.since), ...(failed ? { failed } : {}) };
}
