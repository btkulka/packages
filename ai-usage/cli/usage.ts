// The ai-usage skill's script (bundled into skill/ai-usage/scripts/usage.mjs by build-skill.mjs): one person's AI
// usage on this computer (Claude so far), by the projects they name, as shares of their accounts' plans, with what's
// owed between the payers. It reads Claude Code's transcripts (and a claude.ai data export when given one), keeps what
// it read in its own folder so sessions survive Claude Code's 30-day cleanup, and writes an HTML report. No Benhäus,
// no npm install: Node 18+ and nothing else.
//
// State: $AI_USAGE_HOME, else <Claude Code's folder>/ai-usage (a claude-usage folder from the skill's first version is
// copied in once): config.json (projects, accounts, payers and choices), scan.json (what the transcripts held, read
// incrementally) and chats.json (a claude.ai export, estimated).

import { spawn } from "node:child_process";
import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import {
  dayOf,
  estimateChats,
  finishSession,
  itemize,
  ledgerFor,
  matchFolder,
  newSession,
  normalSplit,
  pathKey,
  periodsOf,
  priceOf,
  splitLabel,
  splitPeriods,
  takeLine,

  usd,
  type Days,
  type EstimatedChat,
  type ExportChat,
  type Matcher,
  type Payment,
  type PeriodSplit,
  type SessionAcc,
} from "../src/index.js";
import { zipEntry } from "./zip.js";

/* ---------------------------------------------------------------- where things are */

const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
const HOME = process.env.AI_USAGE_HOME || process.env.CLAUDE_USAGE_HOME || join(CLAUDE_DIR, "ai-usage");
// The first version kept its state in <Claude Code's folder>/claude-usage: copied here once.
const OLD_HOME = join(CLAUDE_DIR, "claude-usage");
if (!process.env.AI_USAGE_HOME && !process.env.CLAUDE_USAGE_HOME && !existsSync(HOME) && existsSync(OLD_HOME)) {
  mkdirSync(HOME, { recursive: true });
  for (const n of readdirSync(OLD_HOME)) if (n.endsWith(".json")) copyFileSync(join(OLD_HOME, n), join(HOME, n));
}
const file = (name: string) => join(HOME, name);
const readJson = <T>(name: string, fallback: T): T => {
  try {
    return JSON.parse(readFileSync(file(name), "utf8")) as T;
  } catch {
    return fallback;
  }
};
const writeJson = (name: string, v: unknown) => {
  mkdirSync(HOME, { recursive: true });
  writeFileSync(file(name), JSON.stringify(v, null, name === "config.json" ? 2 : 0));
};

/** An account: a provider's plan (Claude so far), what it costs a month with tax, the day it renews, and who pays it. */
interface Account {
  name: string;
  provider: "claude";
  monthly: number;
  start: string;
  /** The payer of the plan (one of the payers' names); without payers there's no owed ledger. */
  payer?: string;
  /** The model claude.ai chats are priced as (their export doesn't say). */
  chatModel: string;
}

interface Config {
  v: 2;
  /** The projects usage is grouped by, in the order they're shown. */
  projects: string[];
  accounts: Account[];
  /** Payer → the projects whose share they pay. Without payers there's no owed ledger. */
  payers?: Record<string, string[]>;
  /** Folder (a path prefix) → project. */
  rules: Record<string, string>;
  /** Item key → project. */
  assign: Record<string, string>;
  /** Item key → its split across projects (fractions). */
  splits: Record<string, Record<string, number>>;
  /** Period key → one party's share of its fee, set by hand. */
  fixed: Record<string, { party: string; amount: number }>;
  payments: (Payment & { party: string })[];
}
const DEFAULTS: Config = { v: 2, projects: [], accounts: [], rules: {}, assign: {}, splits: {}, fixed: {}, payments: [] };
/** The config, a first version's (one plan, parties) read as this one's (an account, payers). */
function loadConfig(): Config {
  const raw = readJson<Partial<Config> & { monthly?: number; start?: string; chatModel?: string; payer?: string; parties?: Record<string, string[]> }>("config.json", {});
  const { monthly, start, chatModel, payer, parties, ...rest } = raw;
  const c: Config = { ...DEFAULTS, ...rest, v: 2 };
  if (!c.accounts?.length && (monthly || start)) c.accounts = [{ name: "Claude", provider: "claude", monthly: monthly ?? 0, start: start ?? "", chatModel: chatModel ?? "claude-opus-5-5", ...(payer && { payer }) }];
  if (!c.payers && parties) c.payers = parties;
  return c;
}
/** The Claude account (the only provider so far), made when the first plan detail is set. */
const claudeAccount = (c: Config): Account => {
  let a = c.accounts.find((x) => x.provider === "claude");
  if (!a) c.accounts.push((a = { name: "Claude", provider: "claude", monthly: 0, start: "", chatModel: "claude-opus-5-5" }));
  return a;
};

/* ---------------------------------------------------------------- reading the transcripts */

interface ScanFile {
  v: 1;
  files: Record<string, { size: number; offset: number; session: string }>;
  sessions: Record<string, SessionAcc>;
  ids: string[];
  at?: string;
}

function transcripts(): { file: string; size: number; session: string }[] {
  const root = join(CLAUDE_DIR, "projects");
  const out: { file: string; size: number; session: string }[] = [];
  if (!existsSync(root)) return out;
  const add = (f: string, session: string) => {
    try {
      out.push({ file: f, size: statSync(f).size, session });
    } catch {
      /* gone since the listing */
    }
  };
  for (const dir of readdirSync(root)) {
    const d = join(root, dir);
    let names: string[];
    try {
      names = readdirSync(d);
    } catch {
      continue;
    }
    for (const n of names) {
      if (n.endsWith(".jsonl")) add(join(d, n), n.slice(0, -6));
      else {
        // A session's subagents: <session>/subagents/agent-*.jsonl, counted as the session's.
        const sub = join(d, n, "subagents");
        if (!existsSync(sub)) continue;
        try {
          for (const f of readdirSync(sub)) if (f.endsWith(".jsonl")) add(join(sub, f), n);
        } catch {
          /* unreadable */
        }
      }
    }
  }
  return out;
}

async function readFrom(f: string, offset: number, size: number, acc: SessionAcc, seen: { has(id: string): boolean; add(id: string): unknown }): Promise<number> {
  if (size <= offset) return offset;
  let rest = "";
  let at = offset;
  const stream = createReadStream(f, { start: offset, end: size - 1, encoding: "utf8", highWaterMark: 1 << 20 });
  for await (const chunk of stream as AsyncIterable<string>) {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop() ?? "";
    for (const raw of lines) {
      at += Buffer.byteLength(raw, "utf8") + 1;
      if (raw) takeLine(acc, raw, seen, { hints: false });
    }
  }
  return at;
}

/** New transcripts read whole, grown ones from where the last scan stopped; ones Claude Code deleted are kept. */
async function scan(): Promise<{ sessions: number; read: number }> {
  let s = readJson<ScanFile>("scan.json", { v: 1, files: {}, sessions: {}, ids: [] });
  const list = transcripts();
  // A transcript that shrank was rewritten: start that file over.
  for (const f of list) if (s.files[f.file] && f.size < s.files[f.file].offset) delete s.files[f.file];
  const seenSet = new Set(s.ids);
  const seen = { has: (id: string) => seenSet.has(id), add: (id: string) => (seenSet.add(id), s.ids.push(id)) };
  let read = 0;
  for (const f of list) {
    const offset = s.files[f.file]?.offset ?? 0;
    if (f.size === offset) continue;
    const acc = (s.sessions[f.session] ??= newSession(f.session));
    try {
      s.files[f.file] = { size: f.size, session: f.session, offset: await readFrom(f.file, offset, f.size, acc, seen) };
      finishSession(acc);
      read++;
    } catch {
      /* locked or gone mid-read: next scan */
    }
  }
  s.at = new Date().toISOString();
  writeJson("scan.json", s);
  return { sessions: Object.values(s.sessions).filter((x) => x.msgs > 0).length, read };
}

/** A claude.ai data export (the zip it emails, or its conversations.json), estimated. */
function importChats(path: string): number {
  const p = resolve(path);
  if (!existsSync(p)) throw new Error(`No file at ${p}.`);
  const text = /\.zip$/i.test(p) ? zipEntry(readFileSync(p), /(^|\/)conversations\.json$/i)?.toString("utf8") : readFileSync(p, "utf8");
  if (text === undefined) throw new Error("That zip has no conversations.json: use the conversations zip from claude.ai's export (Settings › Privacy › Export data).");
  const chats = estimateChats(JSON.parse(text) as ExportChat[]);
  writeJson("chats.json", { importedAt: new Date().toISOString(), file: p, chats });
  return chats.length;
}

/* ---------------------------------------------------------------- items, projects and periods */

interface Item {
  key: string;
  kind: "session" | "chat";
  source: string;
  title: string;
  folder?: string;
  project: string;
  how: "assigned" | "split" | "rule" | "none";
  split?: Record<string, number>;
  start?: string;
  end?: string;
  msgs: number;
  models: string[];
  tokens: number;
  usd: number;
  periods: Record<string, { tokens: number; usd: number }>;
  estimated?: boolean;
}

const NONE = "none";

function resolveProject(c: Config, name: string): string | undefined {
  const n = name.trim().toLowerCase();
  if (n === "none" || n === "unassigned") return NONE;
  return c.projects.find((p) => p.toLowerCase() === n) ?? c.projects.find((p) => p.toLowerCase().startsWith(n));
}
const needProject = (c: Config, name: string) => {
  const p = resolveProject(c, name);
  if (!p) throw new Error(`No project called "${name}". Projects: ${c.projects.join(", ")}.`);
  return p;
};

const sourceOf = (entry?: string) => (entry?.startsWith("sdk-") ? "Agent SDK and headless runs" : entry === "claude-desktop" ? "Claude Desktop's code sessions" : "Claude Code");

function load() {
  const c = loadConfig();
  const acc = c.accounts.find((x) => x.provider === "claude");
  if (!c.projects.length || !acc?.monthly || !acc.start) throw new Error("Not set up yet: run config --projects \"A,B\" --monthly <price with tax> --start <YYYY-MM-DD> first.");
  const s = readJson<ScanFile>("scan.json", { v: 1, files: {}, sessions: {}, ids: [] });
  const chats = readJson<{ chats: EstimatedChat[]; file?: string; importedAt?: string }>("chats.json", { chats: [] });
  const matchers: Matcher[] = Object.entries(c.rules).map(([prefix, project]) => ({ prefix: pathKey(prefix)!, project, how: "rule" }));
  const raw: (Omit<Item, "models" | "tokens" | "usd" | "periods"> & { days: Days })[] = [];
  const machine = hostname();
  const place = (key: string, folder?: string) => {
    const split = c.splits[key];
    if (split) {
      const top = Object.entries(split).sort((a, b) => b[1] - a[1])[0][0];
      return { project: top, how: "split" as const, split };
    }
    if (c.assign[key]) return { project: c.assign[key], how: "assigned" as const };
    const hit = matchFolder(pathKey(folder), matchers);
    return hit ? { project: hit.project, how: "rule" as const } : { project: NONE, how: "none" as const };
  };
  for (const sess of Object.values(s.sessions)) {
    if (!sess.msgs) continue;
    const key = `s:${machine}:${sess.id}`;
    raw.push({ key, kind: "session", source: sourceOf(sess.entry), title: sess.title ?? (sess.cwd ? basename(sess.cwd) : sess.id.slice(0, 8)), folder: sess.cwd, start: sess.start, end: sess.end, msgs: sess.msgs, days: sess.days, ...place(key, sess.cwd) });
  }
  for (const ch of chats.chats) {
    const key = `chat:${ch.id}`;
    const days: Days = Object.fromEntries(Object.entries(ch.days).map(([d, t]) => [d, { [acc.chatModel]: t }]));
    raw.push({ key, kind: "chat", source: "claude.ai chats (estimated)", title: ch.title, start: ch.start, end: ch.end, msgs: ch.msgs, days, estimated: true, ...place(key) });
  }
  const allDays = raw.flatMap((r) => Object.keys(r.days)).sort();
  const periods = periodsOf(acc.start, dayOf(new Date()), allDays[0]);
  const items = raw.map((r) => itemize(r, periods) as Item);
  const partyOf = (p: string) => Object.entries(c.payers ?? {}).find(([, ps]) => ps.some((x) => x.toLowerCase() === p.toLowerCase()))?.[0] ?? acc.payer ?? "plan";
  const summaries = splitPeriods(items, periods, { projects: c.projects, fee: acc.monthly, partyOf, restParty: acc.payer ?? "plan", fixed: c.fixed });
  // Each period's plan dollars per API dollar: an item's share of the plan is its usage at that rate.
  const rate = Object.fromEntries(summaries.map((p) => [p.key, p.billed && p.subUsd > 0 ? p.fee / p.subUsd : 0]));
  const planOf = (it: Item, period?: string) =>
    period ? (it.periods[period]?.usd ?? 0) * (rate[period] ?? 0) : Object.entries(it.periods).reduce((t, [k, n]) => t + n.usd * (rate[k] ?? 0), 0);
  const assumed = [...new Set(items.flatMap((i) => i.models))].map((m) => ({ m, p: priceOf(m) })).filter((x) => x.p.assumed).map((x) => `${x.m} priced as ${x.p.as}`);
  return { c, acc, items, periods, summaries, planOf, partyOf, chats, scannedAt: s.at, assumed };
}
type Loaded = ReturnType<typeof load>;

const pickPeriod = (L: Loaded, arg?: string): PeriodSplit | undefined => {
  if (arg === "all") return undefined;
  if (!arg) return L.summaries.find((p) => p.current) ?? L.summaries[L.summaries.length - 1];
  const p = L.summaries.find((x) => x.key === arg || x.start === arg);
  if (!p) throw new Error(`No period ${arg}. Periods: ${L.summaries.map((x) => x.key).join(", ")}.`);
  return p;
};

/** What each payer who doesn't pay the plan owes the one who does. */
function ledgers(L: Loaded) {
  const { c, acc } = L;
  if (!acc.payer || !c.payers) return [];
  return Object.keys(c.payers)
    .filter((party) => party !== acc.payer)
    .map((party) => ({
      party,
      ...ledgerFor(L.summaries, party, c.payments.filter((p) => p.party === party), (s) => `${s.label}: ${party}'s projects' share${s.fixed ? " (set by hand)" : ""}`),
    }));
}

/* ---------------------------------------------------------------- commands */

type Flags = Record<string, string | true | string[]>;
function parse(argv: string[]): { cmd: string; args: string[]; flags: Flags } {
  const [cmd = "help", ...rest] = argv;
  const args: string[] = [];
  const flags: Flags = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=", 2);
      const val = v ?? (rest[i + 1] && !rest[i + 1].startsWith("--") ? rest[++i] : true);
      const prev = flags[k];
      flags[k] = prev === undefined ? val : ([] as string[]).concat(prev as string | string[], val as string);
    } else args.push(a);
  }
  return { cmd, args, flags };
}
const str = (v: Flags[string] | undefined) => (typeof v === "string" ? v : Array.isArray(v) ? v[v.length - 1] : undefined);
const list = (v: Flags[string] | undefined) => (v === undefined || v === true ? [] : ([] as string[]).concat(v));

function summaryText(L: Loaded, period?: PeriodSplit): string {
  const lines: string[] = [];
  const ps = period ? [period] : L.summaries.filter((p) => p.billed);
  for (const p of ps) {
    lines.push(`${p.label}${p.current ? " (so far)" : ""}: plan ${usd(p.fee)}`);
    for (const id of L.c.projects) {
      const t = p.byProject[id];
      if (t && (t.share > 0.005 || t.usd > 0)) lines.push(`  ${id}: ${usd(t.share)}${L.c.payers ? ` (${L.partyOf(id)})` : ""}`);
    }
    const none = p.byProject[NONE];
    if (none.usd > 0) lines.push(`  unassigned: ${usd(none.usd * (p.subUsd > 0 ? p.fee / p.subUsd : 0))} of the plan waiting, ${L.items.filter((i) => i.project === NONE && i.periods[p.key]).length} items`);
  }
  for (const l of ledgers(L)) lines.push(`${l.party} owes ${L.acc.payer}: ${usd(l.balance)}`);
  if (L.assumed.length) lines.push(`Prices assumed: ${L.assumed.join(", ")}`);
  return lines.join("\n");
}

function rowOf(L: Loaded, i: Item, period?: string) {
  return {
    key: i.key,
    date: (i.end ?? i.start ?? "").slice(0, 10),
    folder: i.folder,
    title: i.title,
    project: i.split ? splitLabel(i.split) : i.project,
    plan_usd: Math.round(L.planOf(i, period) * 100) / 100,
    ...(i.estimated && { estimated: true }),
  };
}

const HELP = `ai-usage: AI usage by project, as shares of each account's plan.

  config [--projects "A,B,C"] [--monthly 216.50] [--start 2026-09-05] [--chat-model claude-opus-5-5]
         [--payer A] [--payer-of "Me=B,C"] [--payer-of "A=A"]    set up the projects, the Claude account and payers (or --show)
  scan [--chats <conversations zip or json>]                     read new usage, then the summary
  summary [--period <YYYY-MM-DD>|all] [--json]                   each period's split
  list [--unassigned] [--project P] [--period ..|all] [--search words] [--limit 50] [--json]
  assign <project|none> <key...>                                 put items in a project
  split <key...> --weights "A=60,B=40"                           share items across projects
  rule <folder> <project|none>                                   every session in a folder
  pay <amount> [--payer P] [--date YYYY-MM-DD] [--note text]     log a payer's payment toward what's owed
  share <period> <amount> [--payer P] | share <period> --clear   set a payer's share of a period by hand
  report [--out file.html] [--no-open]                           the HTML report
State: ${HOME}`;

async function main() {
  const { cmd, args, flags } = parse(process.argv.slice(2));
  const json = flags.json === true;
  const out = (v: unknown, text?: string) => console.log(json || text === undefined ? JSON.stringify(v, null, 2) : text);
  switch (cmd) {
    case "config": {
      const c = loadConfig();
      if (flags.projects) c.projects = String(str(flags.projects)).split(",").map((x) => x.trim()).filter(Boolean);
      if (flags.monthly || flags.start || flags["chat-model"] || flags.payer || flags["account-name"]) {
        const a = claudeAccount(c);
        if (flags.monthly) a.monthly = Number(str(flags.monthly));
        if (flags.start) {
          const s = String(str(flags.start));
          if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error("--start is a date, YYYY-MM-DD.");
          a.start = s;
        }
        if (flags["chat-model"]) a.chatModel = String(str(flags["chat-model"]));
        if (flags.payer) a.payer = String(str(flags.payer));
        if (flags["account-name"]) a.name = String(str(flags["account-name"]));
      }
      for (const p of [...list(flags["payer-of"]), ...list(flags.party)]) {
        const [name, ps] = p.split("=");
        c.payers = { ...(c.payers ?? {}), [name.trim()]: (ps ?? "").split(",").filter((x) => x.trim()).map((x) => needProject(c, x)) };
      }
      if (flags["no-payers"] || flags["no-parties"]) {
        delete c.payers;
        for (const a of c.accounts) delete a.payer;
      }
      for (const a of c.accounts) if (a.payer && c.payers && !c.payers[a.payer]) throw new Error(`The ${a.name} plan's payer "${a.payer}" isn't one of the payers (${Object.keys(c.payers).join(", ")}): name them with --payer-of "${a.payer}=…".`);
      writeJson("config.json", c);
      return out(c, `Saved ${file("config.json")}:\n${JSON.stringify({ projects: c.projects, accounts: c.accounts, payers: c.payers, rules: c.rules }, null, 2)}`);
    }
    case "scan": {
      const got = await scan();
      const chats = flags.chats ? importChats(String(str(flags.chats))) : undefined;
      const L = load();
      return out(
        { ...got, ...(chats !== undefined && { chats }), unassigned: L.items.filter((i) => i.project === NONE).length },
        `Read ${got.read} transcripts; ${got.sessions} sessions kept${chats !== undefined ? `, ${chats} claude.ai chats imported (estimated)` : ""}. ${L.items.filter((i) => i.project === NONE).length} items unassigned.\n\n${summaryText(L)}`,
      );
    }
    case "summary": {
      const L = load();
      const p = pickPeriod(L, str(flags.period) ?? "all");
      if (json)
        return out({
          periods: (p ? [p] : L.summaries).map((s) => ({ period: s.key, label: s.label, fee: s.fee, current: s.current, shares: s.shares, projects: Object.fromEntries(L.c.projects.map((id) => [id, Math.round(s.byProject[id].share * 100) / 100])), unassigned_items: L.items.filter((i) => i.project === NONE && i.periods[s.key]).length })),
          owed: ledgers(L).map((l) => ({ payer: l.party, to: L.acc.payer, balance: l.balance })),
        });
      return out(null, summaryText(L, p));
    }
    case "list": {
      const L = load();
      const p = pickPeriod(L, str(flags.period) ?? "all");
      const words = String(str(flags.search) ?? "").toLowerCase().split(/\s+/).filter(Boolean);
      const proj = str(flags.project) ? needProject(L.c, String(str(flags.project))) : undefined;
      const rows = L.items
        .filter((i) => (p ? i.periods[p.key] : true))
        .filter((i) => (flags.unassigned ? i.project === NONE : proj ? i.project === proj || Boolean(i.split?.[proj]) : true))
        .filter((i) => words.every((w) => `${i.title} ${i.folder ?? ""}`.toLowerCase().includes(w)))
        .sort((a, b) => L.planOf(b, p?.key) - L.planOf(a, p?.key));
      const limit = Number(str(flags.limit) ?? 50);
      const shown = rows.slice(0, limit).map((i) => rowOf(L, i, p?.key));
      if (json) return out({ total: rows.length, items: shown });
      return out(null, shown.map((r) => `${r.key}  ${r.date}  ${usd(r.plan_usd, true).padStart(8)}  ${r.project.padEnd(12)}  ${r.title}${r.folder ? `  [${r.folder}]` : ""}`).join("\n") + `\n${rows.length} items${rows.length > limit ? `, ${limit} shown` : ""}`);
    }
    case "assign": {
      const c = loadConfig();
      const [name, ...keys] = args;
      if (!name || !keys.length) throw new Error("assign <project|none> <key...>");
      const p = needProject(c, name);
      for (const k of keys) {
        delete c.splits[k];
        if (p === NONE) delete c.assign[k];
        else c.assign[k] = p;
      }
      writeJson("config.json", c);
      return out({ assigned: keys.length, project: p }, `${keys.length} → ${p === NONE ? "unassigned" : p}`);
    }
    case "split": {
      const c = loadConfig();
      const weights = Object.fromEntries(String(str(flags.weights) ?? "").split(",").filter(Boolean).map((w) => w.split("=") as [string, string]));
      const split = normalSplit<string>(weights, (k) => needProject(c, k));
      if (!args.length) throw new Error('split <key...> --weights "A=60,B=40"');
      for (const k of args) {
        if (split) {
          c.splits[k] = split as Record<string, number>;
          delete c.assign[k];
        } else {
          delete c.splits[k];
          const one = Object.keys(weights)[0];
          if (one) c.assign[k] = needProject(c, one);
        }
      }
      writeJson("config.json", c);
      return out({ items: args.length, split }, `${args.length} → ${split ? splitLabel(split) : "one project"}`);
    }
    case "rule": {
      const c = loadConfig();
      const [folder, name] = args;
      if (!folder || !name) throw new Error("rule <folder> <project|none>");
      const p = needProject(c, name);
      const key = resolve(folder);
      if (p === NONE) delete c.rules[key];
      else c.rules[key] = p;
      writeJson("config.json", c);
      return out({ folder: key, project: p }, `Every session in ${key} → ${p === NONE ? "unassigned (rule removed)" : p}`);
    }
    case "pay": {
      const c = loadConfig();
      const amount = Number(args[0]);
      if (!(amount > 0)) throw new Error("pay <amount>");
      const planPayer = c.accounts[0]?.payer;
      const party = str(flags.payer) ?? str(flags.party) ?? Object.keys(c.payers ?? {}).find((x) => x !== planPayer);
      if (!party) throw new Error("Set payers first (config --payer … --payer-of …): a payment is one payer's toward the plan's payer.");
      const p = { id: `p${Date.now().toString(36)}`, date: str(flags.date) ?? dayOf(new Date()), amount, party, ...(str(flags.note) && { note: str(flags.note) }) };
      c.payments.push(p);
      writeJson("config.json", c);
      return out(p, `${party} paid ${usd(amount, true)} on ${p.date}.`);
    }
    case "share": {
      const c = loadConfig();
      const [period, amount] = args;
      if (!period) throw new Error("share <period> <amount> [--party P] | share <period> --clear");
      if (flags.clear) delete c.fixed[period];
      else c.fixed[period] = { party: str(flags.payer) ?? str(flags.party) ?? Object.keys(c.payers ?? {}).find((x) => x !== c.accounts[0]?.payer) ?? "plan", amount: Number(amount) };
      writeJson("config.json", c);
      return out(c.fixed, flags.clear ? `${period}: back to the split by usage.` : `${period}: ${c.fixed[period].party}'s share set to ${usd(c.fixed[period].amount)}.`);
    }
    case "report": {
      const L = load();
      const where = resolve(str(flags.out) ?? file(`report-${dayOf(new Date())}.html`));
      mkdirSync(dirname(where), { recursive: true });
      writeFileSync(where, report(L));
      if (flags["no-open"] !== true) openFile(where);
      return out({ report: where }, `${summaryText(L)}\n\nReport: ${where}`);
    }
    default:
      console.log(HELP);
  }
}

function openFile(p: string) {
  const [cmd, args] = process.platform === "win32" ? ["cmd", ["/c", "start", "", p]] : process.platform === "darwin" ? ["open", [p]] : ["xdg-open", [p]];
  try {
    spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: true }).unref();
  } catch {
    /* the path is printed either way */
  }
}

/* ---------------------------------------------------------------- the HTML report */

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
const PALETTE = ["#4f7cff", "#2bb8a6", "#e08a3c", "#c25ad6", "#7aa83a", "#d65a6e", "#3aa0d6", "#b8a12b"];

function report(L: Loaded): string {
  const { c } = L;
  const color = (p: string) => (p === NONE ? "#9aa0a6" : PALETTE[c.projects.indexOf(p) % PALETTE.length]);
  const billed = L.summaries.filter((p) => p.billed).reverse();
  const owed = ledgers(L);
  const valOf = (p: PeriodSplit, id: string) => (id === NONE ? p.byProject[NONE].usd * (p.subUsd > 0 ? p.fee / p.subUsd : 0) : p.byProject[id].share);
  const legend = [...c.projects, NONE].map((p) => `<span class="lg"><i style="background:${color(p)}"></i>${esc(p === NONE ? "Unassigned" : p)}</span>`).join("");
  const periodRows = billed
    .map((p) => {
      const parts = [...c.projects, NONE].map((id) => ({ id, v: valOf(p, id) })).filter((x) => x.v > 0.005);
      const total = parts.reduce((t, x) => t + x.v, 0) || 1;
      const bar = parts.map((x) => `<span title="${esc(x.id === NONE ? "Unassigned" : x.id)}: ${usd(x.v)}" style="flex:${x.v / total};background:${color(x.id)}"></span>`).join("");
      const cells = c.projects.map((id) => `<td class="n">${p.byProject[id].share > 0.005 ? usd(p.byProject[id].share) : "—"}</td>`).join("");
      return `<tr><td>${esc(p.label)}${p.current ? ' <em>so far</em>' : ""}${p.fixed ? ' <em>set by hand</em>' : ""}</td><td class="bar"><div>${bar}</div></td>${cells}<td class="n">${usd(p.fee)}</td></tr>`;
    })
    .join("");
  const ledgerHtml = owed
    .map(
      (l) => `<section><h2>${esc(l.party)} owes ${esc(L.acc.payer)}: ${usd(l.balance)}</h2><table><tr><th>Date</th><th>What</th><th class="n">Amount</th><th class="n">Balance</th></tr>${l.rows
        .map((r) => `<tr><td>${esc(r.date)}</td><td>${esc(r.label)}${r.running ? " <em>still running</em>" : ""}</td><td class="n">${usd(r.amount, true)}</td><td class="n">${usd(r.balance, true)}</td></tr>`)
        .join("")}</table></section>`,
    )
    .join("");
  const top = (proj: string) =>
    L.items
      .filter((i) => i.project === proj || Boolean(i.split?.[proj]))
      .sort((a, b) => L.planOf(b) - L.planOf(a))
      .slice(0, 12)
      .map((i) => `<tr><td>${esc((i.end ?? i.start ?? "").slice(0, 10))}</td><td>${esc(i.title)}${i.estimated ? " <em>est.</em>" : ""}<div class="sub">${esc(i.folder ?? i.source)}</div></td><td>${esc(i.split ? splitLabel(i.split) : "")}</td><td class="n">${usd(L.planOf(i), true)}</td></tr>`)
      .join("");
  const byProject = [...c.projects, NONE]
    .map((p) => ({ p, rows: top(p) }))
    .filter((x) => x.rows)
    .map((x) => `<section><h3><i class="sw" style="background:${color(x.p)}"></i>${esc(x.p === NONE ? "Unassigned" : x.p)}</h3><table><tr><th>Last used</th><th>Session or chat</th><th>Split</th><th class="n">Plan share</th></tr>${x.rows}</table></section>`)
    .join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Claude usage by project</title>
<style>
:root{color-scheme:light dark;--bg:#fbfbfc;--ink:#1d1f23;--ink2:#5b616b;--line:#e3e5e8;--card:#fff}
@media(prefers-color-scheme:dark){:root{--bg:#121316;--ink:#eceef1;--ink2:#9aa1ab;--line:#2a2d33;--card:#1a1c20}}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.45 system-ui,-apple-system,Segoe UI,sans-serif}
main{max-width:1000px;margin:0 auto;padding:32px 20px 60px}
h1{font-size:24px;margin:0 0 4px}h2{font-size:17px;margin:28px 0 10px}h3{font-size:15px;margin:22px 0 8px;display:flex;align-items:center;gap:8px}
.meta{color:var(--ink2)}section{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:4px 16px 14px;margin-top:16px}
table{width:100%;border-collapse:collapse}th{text-align:left;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--ink2);padding:10px 8px 6px}
td{padding:7px 8px;border-top:1px solid var(--line);vertical-align:middle}.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
em{font-style:normal;color:var(--ink2);font-size:12px}.sub{color:var(--ink2);font-size:12px;word-break:break-all}
.bar{width:38%}.bar div{display:flex;gap:2px;height:14px;border-radius:4px;overflow:hidden}.bar span{min-width:2px}
.lg{display:inline-flex;align-items:center;gap:6px;margin:8px 14px 0 0;color:var(--ink2)}.lg i,.sw{width:10px;height:10px;border-radius:3px;display:inline-block}
</style></head><body><main>
<h1>Claude usage by project</h1>
<div class="meta">${esc(L.acc.name)} plan ${usd(L.acc.monthly, true)} a month from ${esc(L.acc.start)} · ${L.items.length} sessions and chats · read ${esc((L.scannedAt ?? "").slice(0, 16).replace("T", " "))} on ${esc(hostname())}${L.chats.importedAt ? ` · claude.ai chats estimated from an export of ${esc(L.chats.importedAt.slice(0, 10))}` : ""}</div>
<p class="meta">Each month's plan is split by what each project used, weighed at API list prices. Unassigned usage waits outside the split until it's assigned.</p>
${ledgerHtml}
<section><h2>The plan, by month</h2><div>${legend}</div><table><tr><th>Period</th><th>Split</th>${c.projects.map((p) => `<th class="n">${esc(p)}</th>`).join("")}<th class="n">Plan</th></tr>${periodRows}</table></section>
<h2>Where it went</h2>${byProject}
${L.assumed.length ? `<p class="meta">Prices assumed: ${esc(L.assumed.join(", "))}.</p>` : ""}
</main></body></html>`;
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
