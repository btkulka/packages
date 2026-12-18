// ai-usage: AI usage by project, as shares of each account plan. Built from @btkulka/ai-usage; run with node.

// cli/usage.ts
import { spawn } from "node:child_process";
import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

// src/prices.ts
var zeroTok = () => ({ in: 0, out: 0, cr: 0, cw5: 0, cw1: 0 });
function addTok(a, b) {
  a.in += b.in ?? 0;
  a.out += b.out ?? 0;
  a.cr += b.cr ?? 0;
  a.cw5 += b.cw5 ?? 0;
  a.cw1 += b.cw1 ?? 0;
  return a;
}
var tokTotal = (t) => t.in + t.out + t.cr + t.cw5 + t.cw1;
var PRICES = {
  "claude-fable-5-1": { in: 10, out: 50, cr: 0.25 },
  "claude-mythos-5-1": { in: 10, out: 50, cr: 0.25 },
  "claude-fable-5": { in: 10, out: 50, cr: 1 },
  "claude-mythos-5": { in: 10, out: 50, cr: 1 },
  "claude-opus-5-5": { in: 4, out: 20, cr: 0.2 },
  "claude-opus-5": { in: 5, out: 25, cr: 0.5 },
  "claude-opus-4-8": { in: 5, out: 25, cr: 0.5 },
  "claude-opus-4-7": { in: 5, out: 25, cr: 0.5 },
  "claude-opus-4-6": { in: 5, out: 25, cr: 0.5 },
  "claude-opus-4-5": { in: 5, out: 25, cr: 0.5 },
  "claude-sonnet-5-5": { in: 2, out: 10, cr: 0.2 },
  "claude-sonnet-5": { in: 2, out: 10, cr: 0.2 },
  "claude-sonnet-4-6": { in: 3, out: 15, cr: 0.3 },
  "claude-sonnet-4-5": { in: 3, out: 15, cr: 0.3 },
  "claude-haiku-5-5": { in: 0.1, out: 0.5, cr: 0.01 },
  "claude-haiku-4-5": { in: 1, out: 5, cr: 0.1 }
};
var FAMILY = [
  [/fable|mythos/, "claude-fable-5-1"],
  [/opus/, "claude-opus-5-5"],
  [/sonnet/, "claude-sonnet-5-5"],
  [/haiku/, "claude-haiku-5-5"]
];
var FREE = { in: 0, out: 0, cr: 0 };
function priceOf(model) {
  const m = model.toLowerCase().replace(/-\d{8}$/, "").replace(/^(anthropic\.|us\.anthropic\.)/, "");
  if (PRICES[m]) return { price: PRICES[m], assumed: false };
  if (m === "<synthetic>" || !m) return { price: FREE, assumed: false };
  const fam = FAMILY.find(([re]) => re.test(m));
  return fam ? { price: PRICES[fam[1]], assumed: true, as: fam[1] } : { price: PRICES["claude-opus-5-5"], assumed: true, as: "claude-opus-5-5" };
}
function costOf(model, t) {
  const p = priceOf(model).price;
  return (t.in * p.in + t.out * p.out + t.cr * p.cr + t.cw5 * p.in * 1.25 + t.cw1 * p.in * 2) / 1e6;
}
function tokOfUsage(u) {
  const x = u.speed === "fast" ? 2 : 1;
  const cw5 = u.cache_creation?.ephemeral_5m_input_tokens;
  const cw1 = u.cache_creation?.ephemeral_1h_input_tokens;
  const cw = u.cache_creation_input_tokens ?? 0;
  return {
    in: (u.input_tokens ?? 0) * x,
    out: (u.output_tokens ?? 0) * x,
    cr: (u.cache_read_input_tokens ?? 0) * x,
    // Older transcripts give only the total written: priced as 5-minute writes.
    cw5: (cw5 ?? (cw1 === void 0 ? cw : 0)) * x,
    cw1: (cw1 ?? 0) * x
  };
}

// src/periods.ts
var pad = (n) => String(n).padStart(2, "0");
var dayOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
var parseDay = (s) => {
  const [y, m, d] = s.split("-").map(Number);
  return { y, m, d };
};
function addMonths(day, n) {
  const { y, m, d } = parseDay(day);
  const first = new Date(y, m - 1 + n, 1);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return dayOf(new Date(first.getFullYear(), first.getMonth(), Math.min(d, last)));
}
var short = (day, year = false) => (/* @__PURE__ */ new Date(`${day}T12:00:00`)).toLocaleDateString("en-US", { month: "short", day: "numeric", ...year && { year: "numeric" } });
function periodsOf(start, today, firstUse) {
  const out = [];
  if (firstUse && firstUse < start) out.push({ key: "pre", start: firstUse, end: start, label: `Before ${short(start)}`, current: false, billed: false });
  for (let i = 0; i < 240; i++) {
    const s = addMonths(start, i);
    if (s > today) break;
    const e = addMonths(start, i + 1);
    const last = dayOf(new Date((/* @__PURE__ */ new Date(`${e}T12:00:00`)).getTime() - 864e5));
    out.push({ key: s, start: s, end: e, label: `${short(s)} \u2013 ${short(last)}`, current: today >= s && today < e, billed: true });
  }
  return out;
}
var periodFor = (day, periods) => periods.find((p) => day >= p.start && day < p.end)?.key;

// src/folders.ts
var pathKey = (path) => path ? path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() : void 0;
var RANK = { rule: 3, tool: 2, default: 1 };
function matchFolder(key, matchers) {
  if (key === void 0 || key === "") return void 0;
  let best;
  for (const m of matchers) {
    if (!m.prefix || !(key === m.prefix || key.startsWith(`${m.prefix}/`))) continue;
    if (!best || m.prefix.length > best.prefix.length || m.prefix.length === best.prefix.length && RANK[m.how] > RANK[best.how]) best = m;
  }
  return best;
}

// src/items.ts
function itemize(raw, periods) {
  const { days, ...rest } = raw;
  const per = {};
  const models = /* @__PURE__ */ new Set();
  let tokens = 0;
  let usd2 = 0;
  for (const [day, byModel] of Object.entries(days)) {
    const p = periodFor(day, periods);
    for (const [model, t] of Object.entries(byModel)) {
      if (model !== "<synthetic>") models.add(model);
      const n = tokTotal(t);
      const c = costOf(model, t);
      tokens += n;
      usd2 += c;
      if (!p) continue;
      const slot = per[p] ??= { tokens: 0, usd: 0 };
      slot.tokens += n;
      slot.usd += c;
    }
  }
  return { ...rest, models: [...models], tokens, usd: usd2, periods: per };
}
function partsOf(it) {
  return it.split ? Object.entries(it.split).filter(([, f]) => f > 0) : [[it.project, 1]];
}
function normalSplit(weights, resolve2) {
  if (Array.isArray(weights)) weights = Object.fromEntries(weights.map((p) => [p, 1]));
  if (!weights || typeof weights !== "object") return void 0;
  const out = {};
  let sum = 0;
  for (const [k, v] of Object.entries(weights)) {
    const p = resolve2(k);
    const n = Number(v);
    if (!p) throw new Error(`No project called ${k}.`);
    if (!(n > 0)) continue;
    out[p] = (out[p] ?? 0) + n;
    sum += n;
  }
  const ids = Object.keys(out);
  if (ids.length < 2) return void 0;
  for (const id of ids) out[id] = out[id] / sum;
  return out;
}
var splitLabel = (split, nameOf = (p) => p) => Object.entries(split).sort((a, b) => b[1] - a[1]).map(([id, f]) => `${nameOf(id)} ${Math.round(f * 100)}%`).join(" \xB7 ");

// src/summary.ts
var blank = () => ({ tokens: 0, usd: 0, share: 0, items: 0 });
function splitPeriods(items, periods, o) {
  const inPlan = o.inPlan ?? (() => true);
  return periods.map((p) => {
    const byProject = Object.fromEntries([...o.projects, "none"].map((b) => [b, blank()]));
    const bySource = Object.fromEntries((o.sources ?? []).map((s) => [s, { tokens: 0, usd: 0 }]));
    const outside = {};
    for (const it of items) {
      const n = it.periods[p.key];
      if (!n) continue;
      const src = bySource[it.source] ??= { tokens: 0, usd: 0 };
      src.tokens += n.tokens;
      src.usd += n.usd;
      const plan = inPlan(it);
      for (const [b, f] of partsOf(it)) {
        if (!plan) {
          const who = b === "none" ? "none" : o.partyOf(b);
          outside[who] = (outside[who] ?? 0) + n.usd * f;
          continue;
        }
        const t = byProject[b] ??= blank();
        t.tokens += n.tokens * f;
        t.usd += n.usd * f;
        t.items++;
      }
    }
    const subUsd = Object.values(byProject).reduce((s, t) => s + t.usd, 0);
    const assigned = subUsd - byProject.none.usd;
    const fee = p.billed ? o.fee : 0;
    const shares = {};
    for (const id of o.projects) {
      const share = assigned > 0 ? fee * byProject[id].usd / assigned : 0;
      byProject[id].share = share;
      const who = o.partyOf(id);
      shares[who] = (shares[who] ?? 0) + share;
    }
    const set = p.billed ? o.fixed?.[p.key] : void 0;
    if (set) {
      const want = Math.min(fee, Math.max(0, set.amount));
      const was = shares[set.party] ?? 0;
      const othersWas = fee - was;
      for (const id of o.projects) {
        const t = byProject[id];
        t.share = o.partyOf(id) === set.party ? was > 0 ? t.share * want / was : 0 : othersWas > 0 ? t.share * (fee - want) / othersWas : 0;
      }
      for (const k of Object.keys(shares)) shares[k] = 0;
      for (const id of o.projects) shares[o.partyOf(id)] = (shares[o.partyOf(id)] ?? 0) + byProject[id].share;
      shares[set.party] = want;
    }
    const sharedOut = Object.values(shares).reduce((s, v) => s + v, 0);
    if (fee - sharedOut > 1e-6) shares[o.restParty] = (shares[o.restParty] ?? 0) + (fee - sharedOut);
    return { ...p, byProject, bySource, subUsd, unassignedUsd: byProject.none.usd, outside, shares, fee, ...set && { fixed: true } };
  });
}
function ledgerFor(summaries, party, payments, label) {
  const lines = [];
  for (const s of summaries) {
    if (!s.billed) continue;
    lines.push({ date: s.start, kind: "charge", label: label(s), amount: (s.shares[party] ?? 0) + (s.outside[party] ?? 0), period: s.key, ...s.current && { running: true } });
  }
  for (const p of payments) lines.push({ date: p.date, kind: "payment", label: p.note ? `Paid \xB7 ${p.note}` : "Paid", amount: -p.amount, payment: p.id });
  lines.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.kind === "charge" ? -1 : 1);
  let balance = 0;
  const rows = lines.map((l) => ({ ...l, balance: balance = Math.round((balance + l.amount) * 100) / 100 }));
  return { rows, balance };
}

// src/transcripts.ts
var newSession = (id) => ({ id, msgs: 0, days: {}, hints: {} });
function finishSession(acc) {
  acc.title = acc.customTitle ?? acc.aiTitle ?? acc.prompt;
  return acc;
}
var SOURCE_PATH = /[a-z]:[\\/]+source[\\/]+([a-z0-9._-]+(?:[\\/]+[a-z0-9._-]+)?)/gi;
function sourceHints(acc, block) {
  const input = block.input;
  if (!input) return;
  if (/load_context$/.test(block.name ?? "") && typeof input.id === "string") {
    const k = `tool:${input.id.toLowerCase()}`;
    acc.hints[k] = (acc.hints[k] ?? 0) + 3;
    return;
  }
  const text = JSON.stringify(input).slice(0, 4e3).replace(/\\\\/g, "/");
  for (const m of text.matchAll(SOURCE_PATH)) {
    const k = m[1].replace(/\\/g, "/").toLowerCase();
    acc.hints[k] = (acc.hints[k] ?? 0) + 1;
  }
}
function promptOf(content) {
  const text = typeof content === "string" ? content : Array.isArray(content) ? content.find((c) => c?.type === "text")?.text : void 0;
  const t = text?.trim();
  if (!t || t.startsWith("<") || t.startsWith("[Request interrupted")) return void 0;
  return t.replace(/\s+/g, " ").slice(0, 120);
}
function takeLine(acc, raw, seen, o = {}) {
  if (raw.length > (o.longLine ?? 2e6)) return;
  const assistant = raw.includes('"type":"assistant"');
  const title = !assistant && (raw.startsWith('{"type":"ai-title"') || raw.startsWith('{"type":"custom-title"'));
  const user = !assistant && !acc.prompt && raw.includes('"type":"user"');
  const where = !acc.cwd && raw.includes('"cwd"');
  if (!assistant && !title && !user && !where) return;
  let l;
  try {
    l = JSON.parse(raw);
  } catch {
    return;
  }
  if (l.cwd && !acc.cwd) acc.cwd = l.cwd;
  if (l.entrypoint && !acc.entry) acc.entry = l.entrypoint;
  if (l.type === "ai-title" && l.aiTitle) acc.aiTitle = l.aiTitle;
  if (l.type === "custom-title" && l.customTitle) acc.customTitle = l.customTitle;
  if (l.type === "user" && !l.isMeta && !acc.prompt) acc.prompt = promptOf(l.message?.content);
  if (l.type !== "assistant" || !l.message) return;
  const m = l.message;
  const hints = o.hints === void 0 ? sourceHints : o.hints;
  if (hints && Array.isArray(m.content)) {
    for (const b of m.content) if (b?.type === "tool_use") hints(acc, b);
  }
  const u = m.usage;
  if (!u || !m.id || seen.has(m.id)) return;
  seen.add(m.id);
  const ts = l.timestamp;
  if (ts) {
    if (!acc.start || ts < acc.start) acc.start = ts;
    if (!acc.end || ts > acc.end) acc.end = ts;
  }
  const day = dayOf(ts ? new Date(ts) : /* @__PURE__ */ new Date());
  const byModel = acc.days[day] ??= {};
  addTok(byModel[m.model ?? "unknown"] ??= zeroTok(), tokOfUsage(u));
  acc.msgs++;
}

// src/chats.ts
var estimate = (chars) => Math.ceil(chars / 4);
function messageChars(m) {
  const parts = m.content?.length ? m.content.map((c) => (c.text ?? "") + (c.input ? JSON.stringify(c.input) : "") + (c.content ? JSON.stringify(c.content) : "")).join("") : m.text ?? "";
  return parts.length + (m.attachments ?? []).reduce((s, a) => s + (a.extracted_content?.length ?? 0), 0);
}
function estimateChats(list2) {
  return list2.filter((c) => c.uuid && c.chat_messages?.length).map((c) => {
    const days = {};
    let context = 0;
    let last = 0;
    let msgs = 0;
    for (const m of c.chat_messages) {
      const n = estimate(messageChars(m));
      if (m.sender === "assistant") {
        const day = dayOf(new Date(m.created_at ?? c.created_at ?? Date.now()));
        addTok(days[day] ??= zeroTok(), { cr: Math.max(0, context - last), in: last, out: n });
        msgs++;
      } else last = n;
      context += n;
    }
    const summary = c.summary?.trim().replace(/\s+/g, " ").slice(0, 500);
    return { id: c.uuid, title: c.name || "Untitled chat", start: c.created_at, end: c.updated_at, msgs, days, ...summary && { summary } };
  }).filter((c) => c.msgs > 0);
}

// src/format.ts
function usd(n, cents) {
  const v = Math.abs(n) < 5e-3 ? 0 : n;
  return v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: cents || Math.abs(v) < 100 ? 2 : 0, minimumFractionDigits: cents || Math.abs(v) < 100 ? 2 : 0 });
}

// cli/zip.ts
import { inflateRawSync } from "node:zlib";
var EOCD = 101010256;
var CENTRAL = 33639248;
var LOCAL = 67324752;
function zipEntry(zip, name) {
  let end = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65557); i--) {
    if (zip.readUInt32LE(i) === EOCD) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error("That file isn't a zip.");
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  for (let n = 0; n < count; n++) {
    if (zip.readUInt32LE(at) !== CENTRAL) throw new Error("The zip's directory is damaged.");
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLen = zip.readUInt16LE(at + 28);
    const extraLen = zip.readUInt16LE(at + 30);
    const commentLen = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const entry = zip.toString("utf8", at + 46, at + 46 + nameLen);
    at += 46 + nameLen + extraLen + commentLen;
    if (!name.test(entry)) continue;
    if (zip.readUInt32LE(local) !== LOCAL) throw new Error("The zip's entry is damaged.");
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + size);
    if (method === 0) return Buffer.from(data);
    if (method === 8) return inflateRawSync(data);
    throw new Error(`The zip packs ${entry} in a way this can't read (method ${method}).`);
  }
  return void 0;
}

// cli/usage.ts
var CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
var HOME = process.env.AI_USAGE_HOME || process.env.CLAUDE_USAGE_HOME || join(CLAUDE_DIR, "ai-usage");
var OLD_HOME = join(CLAUDE_DIR, "claude-usage");
if (!process.env.AI_USAGE_HOME && !process.env.CLAUDE_USAGE_HOME && !existsSync(HOME) && existsSync(OLD_HOME)) {
  mkdirSync(HOME, { recursive: true });
  for (const n of readdirSync(OLD_HOME)) if (n.endsWith(".json")) copyFileSync(join(OLD_HOME, n), join(HOME, n));
}
var file = (name) => join(HOME, name);
var readJson = (name, fallback) => {
  try {
    return JSON.parse(readFileSync(file(name), "utf8"));
  } catch {
    return fallback;
  }
};
var writeJson = (name, v) => {
  mkdirSync(HOME, { recursive: true });
  writeFileSync(file(name), JSON.stringify(v, null, name === "config.json" ? 2 : 0));
};
var DEFAULTS = { v: 2, projects: [], accounts: [], rules: {}, assign: {}, splits: {}, fixed: {}, payments: [] };
function loadConfig() {
  const raw = readJson("config.json", {});
  const { monthly, start, chatModel, payer, parties, ...rest } = raw;
  const c = { ...DEFAULTS, ...rest, v: 2 };
  if (!c.accounts?.length && (monthly || start)) c.accounts = [{ name: "Claude", provider: "claude", monthly: monthly ?? 0, start: start ?? "", chatModel: chatModel ?? "claude-opus-5-5", ...payer && { payer } }];
  if (!c.payers && parties) c.payers = parties;
  return c;
}
var claudeAccount = (c) => {
  let a = c.accounts.find((x) => x.provider === "claude");
  if (!a) c.accounts.push(a = { name: "Claude", provider: "claude", monthly: 0, start: "", chatModel: "claude-opus-5-5" });
  return a;
};
function transcripts() {
  const root = join(CLAUDE_DIR, "projects");
  const out = [];
  if (!existsSync(root)) return out;
  const add = (f, session) => {
    try {
      out.push({ file: f, size: statSync(f).size, session });
    } catch {
    }
  };
  for (const dir of readdirSync(root)) {
    const d = join(root, dir);
    let names;
    try {
      names = readdirSync(d);
    } catch {
      continue;
    }
    for (const n of names) {
      if (n.endsWith(".jsonl")) add(join(d, n), n.slice(0, -6));
      else {
        const sub = join(d, n, "subagents");
        if (!existsSync(sub)) continue;
        try {
          for (const f of readdirSync(sub)) if (f.endsWith(".jsonl")) add(join(sub, f), n);
        } catch {
        }
      }
    }
  }
  return out;
}
async function readFrom(f, offset, size, acc, seen) {
  if (size <= offset) return offset;
  let rest = "";
  let at = offset;
  const stream = createReadStream(f, { start: offset, end: size - 1, encoding: "utf8", highWaterMark: 1 << 20 });
  for await (const chunk of stream) {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop() ?? "";
    for (const raw of lines) {
      at += Buffer.byteLength(raw, "utf8") + 1;
      if (raw) takeLine(acc, raw, seen, { hints: false });
    }
  }
  return at;
}
async function scan() {
  let s = readJson("scan.json", { v: 1, files: {}, sessions: {}, ids: [] });
  const list2 = transcripts();
  for (const f of list2) if (s.files[f.file] && f.size < s.files[f.file].offset) delete s.files[f.file];
  const seenSet = new Set(s.ids);
  const seen = { has: (id) => seenSet.has(id), add: (id) => (seenSet.add(id), s.ids.push(id)) };
  let read = 0;
  for (const f of list2) {
    const offset = s.files[f.file]?.offset ?? 0;
    if (f.size === offset) continue;
    const acc = s.sessions[f.session] ??= newSession(f.session);
    try {
      s.files[f.file] = { size: f.size, session: f.session, offset: await readFrom(f.file, offset, f.size, acc, seen) };
      finishSession(acc);
      read++;
    } catch {
    }
  }
  s.at = (/* @__PURE__ */ new Date()).toISOString();
  writeJson("scan.json", s);
  return { sessions: Object.values(s.sessions).filter((x) => x.msgs > 0).length, read };
}
function importChats(path) {
  const p = resolve(path);
  if (!existsSync(p)) throw new Error(`No file at ${p}.`);
  const text = /\.zip$/i.test(p) ? zipEntry(readFileSync(p), /(^|\/)conversations\.json$/i)?.toString("utf8") : readFileSync(p, "utf8");
  if (text === void 0) throw new Error("That zip has no conversations.json: use the conversations zip from claude.ai's export (Settings \u203A Privacy \u203A Export data).");
  const chats = estimateChats(JSON.parse(text));
  writeJson("chats.json", { importedAt: (/* @__PURE__ */ new Date()).toISOString(), file: p, chats });
  return chats.length;
}
var NONE = "none";
function resolveProject(c, name) {
  const n = name.trim().toLowerCase();
  if (n === "none" || n === "unassigned") return NONE;
  return c.projects.find((p) => p.toLowerCase() === n) ?? c.projects.find((p) => p.toLowerCase().startsWith(n));
}
var needProject = (c, name) => {
  const p = resolveProject(c, name);
  if (!p) throw new Error(`No project called "${name}". Projects: ${c.projects.join(", ")}.`);
  return p;
};
var sourceOf = (entry) => entry?.startsWith("sdk-") ? "Agent SDK and headless runs" : entry === "claude-desktop" ? "Claude Desktop's code sessions" : "Claude Code";
function load() {
  const c = loadConfig();
  const acc = c.accounts.find((x) => x.provider === "claude");
  if (!c.projects.length || !acc?.monthly || !acc.start) throw new Error('Not set up yet: run config --projects "A,B" --monthly <price with tax> --start <YYYY-MM-DD> first.');
  const s = readJson("scan.json", { v: 1, files: {}, sessions: {}, ids: [] });
  const chats = readJson("chats.json", { chats: [] });
  const matchers = Object.entries(c.rules).map(([prefix, project]) => ({ prefix: pathKey(prefix), project, how: "rule" }));
  const raw = [];
  const machine = hostname();
  const place = (key, folder) => {
    const split = c.splits[key];
    if (split) {
      const top = Object.entries(split).sort((a, b) => b[1] - a[1])[0][0];
      return { project: top, how: "split", split };
    }
    if (c.assign[key]) return { project: c.assign[key], how: "assigned" };
    const hit = matchFolder(pathKey(folder), matchers);
    return hit ? { project: hit.project, how: "rule" } : { project: NONE, how: "none" };
  };
  for (const sess of Object.values(s.sessions)) {
    if (!sess.msgs) continue;
    const key = `s:${machine}:${sess.id}`;
    raw.push({ key, kind: "session", source: sourceOf(sess.entry), title: sess.title ?? (sess.cwd ? basename(sess.cwd) : sess.id.slice(0, 8)), folder: sess.cwd, start: sess.start, end: sess.end, msgs: sess.msgs, days: sess.days, ...place(key, sess.cwd) });
  }
  for (const ch of chats.chats) {
    const key = `chat:${ch.id}`;
    const days = Object.fromEntries(Object.entries(ch.days).map(([d, t]) => [d, { [acc.chatModel]: t }]));
    raw.push({ key, kind: "chat", source: "claude.ai chats (estimated)", title: ch.title, start: ch.start, end: ch.end, msgs: ch.msgs, days, estimated: true, ...place(key) });
  }
  const allDays = raw.flatMap((r) => Object.keys(r.days)).sort();
  const periods = periodsOf(acc.start, dayOf(/* @__PURE__ */ new Date()), allDays[0]);
  const items = raw.map((r) => itemize(r, periods));
  const partyOf = (p) => Object.entries(c.payers ?? {}).find(([, ps]) => ps.some((x) => x.toLowerCase() === p.toLowerCase()))?.[0] ?? acc.payer ?? "plan";
  const summaries = splitPeriods(items, periods, { projects: c.projects, fee: acc.monthly, partyOf, restParty: acc.payer ?? "plan", fixed: c.fixed });
  const rate = Object.fromEntries(summaries.map((p) => [p.key, p.billed && p.subUsd > 0 ? p.fee / p.subUsd : 0]));
  const planOf = (it, period) => period ? (it.periods[period]?.usd ?? 0) * (rate[period] ?? 0) : Object.entries(it.periods).reduce((t, [k, n]) => t + n.usd * (rate[k] ?? 0), 0);
  const assumed = [...new Set(items.flatMap((i) => i.models))].map((m) => ({ m, p: priceOf(m) })).filter((x) => x.p.assumed).map((x) => `${x.m} priced as ${x.p.as}`);
  return { c, acc, items, periods, summaries, planOf, partyOf, chats, scannedAt: s.at, assumed };
}
var pickPeriod = (L, arg) => {
  if (arg === "all") return void 0;
  if (!arg) return L.summaries.find((p2) => p2.current) ?? L.summaries[L.summaries.length - 1];
  const p = L.summaries.find((x) => x.key === arg || x.start === arg);
  if (!p) throw new Error(`No period ${arg}. Periods: ${L.summaries.map((x) => x.key).join(", ")}.`);
  return p;
};
function ledgers(L) {
  const { c, acc } = L;
  if (!acc.payer || !c.payers) return [];
  return Object.keys(c.payers).filter((party) => party !== acc.payer).map((party) => ({
    party,
    ...ledgerFor(L.summaries, party, c.payments.filter((p) => p.party === party), (s) => `${s.label}: ${party}'s projects' share${s.fixed ? " (set by hand)" : ""}`)
  }));
}
function parse(argv) {
  const [cmd = "help", ...rest] = argv;
  const args = [];
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=", 2);
      const val = v ?? (rest[i + 1] && !rest[i + 1].startsWith("--") ? rest[++i] : true);
      const prev = flags[k];
      flags[k] = prev === void 0 ? val : [].concat(prev, val);
    } else args.push(a);
  }
  return { cmd, args, flags };
}
var str = (v) => typeof v === "string" ? v : Array.isArray(v) ? v[v.length - 1] : void 0;
var list = (v) => v === void 0 || v === true ? [] : [].concat(v);
function summaryText(L, period) {
  const lines = [];
  const ps = period ? [period] : L.summaries.filter((p) => p.billed);
  for (const p of ps) {
    lines.push(`${p.label}${p.current ? " (so far)" : ""}: plan ${usd(p.fee)}`);
    for (const id of L.c.projects) {
      const t = p.byProject[id];
      if (t && (t.share > 5e-3 || t.usd > 0)) lines.push(`  ${id}: ${usd(t.share)}${L.c.payers ? ` (${L.partyOf(id)})` : ""}`);
    }
    const none = p.byProject[NONE];
    if (none.usd > 0) lines.push(`  unassigned: ${usd(none.usd * (p.subUsd > 0 ? p.fee / p.subUsd : 0))} of the plan waiting, ${L.items.filter((i) => i.project === NONE && i.periods[p.key]).length} items`);
  }
  for (const l of ledgers(L)) lines.push(`${l.party} owes ${L.acc.payer}: ${usd(l.balance)}`);
  if (L.assumed.length) lines.push(`Prices assumed: ${L.assumed.join(", ")}`);
  return lines.join("\n");
}
function rowOf(L, i, period) {
  return {
    key: i.key,
    date: (i.end ?? i.start ?? "").slice(0, 10),
    folder: i.folder,
    title: i.title,
    project: i.split ? splitLabel(i.split) : i.project,
    plan_usd: Math.round(L.planOf(i, period) * 100) / 100,
    ...i.estimated && { estimated: true }
  };
}
var HELP = `ai-usage: AI usage by project, as shares of each account's plan.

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
  const out = (v, text) => console.log(json || text === void 0 ? JSON.stringify(v, null, 2) : text);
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
        c.payers = { ...c.payers ?? {}, [name.trim()]: (ps ?? "").split(",").filter((x) => x.trim()).map((x) => needProject(c, x)) };
      }
      if (flags["no-payers"] || flags["no-parties"]) {
        delete c.payers;
        for (const a of c.accounts) delete a.payer;
      }
      for (const a of c.accounts) if (a.payer && c.payers && !c.payers[a.payer]) throw new Error(`The ${a.name} plan's payer "${a.payer}" isn't one of the payers (${Object.keys(c.payers).join(", ")}): name them with --payer-of "${a.payer}=\u2026".`);
      writeJson("config.json", c);
      return out(c, `Saved ${file("config.json")}:
${JSON.stringify({ projects: c.projects, accounts: c.accounts, payers: c.payers, rules: c.rules }, null, 2)}`);
    }
    case "scan": {
      const got = await scan();
      const chats = flags.chats ? importChats(String(str(flags.chats))) : void 0;
      const L = load();
      return out(
        { ...got, ...chats !== void 0 && { chats }, unassigned: L.items.filter((i) => i.project === NONE).length },
        `Read ${got.read} transcripts; ${got.sessions} sessions kept${chats !== void 0 ? `, ${chats} claude.ai chats imported (estimated)` : ""}. ${L.items.filter((i) => i.project === NONE).length} items unassigned.

${summaryText(L)}`
      );
    }
    case "summary": {
      const L = load();
      const p = pickPeriod(L, str(flags.period) ?? "all");
      if (json)
        return out({
          periods: (p ? [p] : L.summaries).map((s) => ({ period: s.key, label: s.label, fee: s.fee, current: s.current, shares: s.shares, projects: Object.fromEntries(L.c.projects.map((id) => [id, Math.round(s.byProject[id].share * 100) / 100])), unassigned_items: L.items.filter((i) => i.project === NONE && i.periods[s.key]).length })),
          owed: ledgers(L).map((l) => ({ payer: l.party, to: L.acc.payer, balance: l.balance }))
        });
      return out(null, summaryText(L, p));
    }
    case "list": {
      const L = load();
      const p = pickPeriod(L, str(flags.period) ?? "all");
      const words = String(str(flags.search) ?? "").toLowerCase().split(/\s+/).filter(Boolean);
      const proj = str(flags.project) ? needProject(L.c, String(str(flags.project))) : void 0;
      const rows = L.items.filter((i) => p ? i.periods[p.key] : true).filter((i) => flags.unassigned ? i.project === NONE : proj ? i.project === proj || Boolean(i.split?.[proj]) : true).filter((i) => words.every((w) => `${i.title} ${i.folder ?? ""}`.toLowerCase().includes(w))).sort((a, b) => L.planOf(b, p?.key) - L.planOf(a, p?.key));
      const limit = Number(str(flags.limit) ?? 50);
      const shown = rows.slice(0, limit).map((i) => rowOf(L, i, p?.key));
      if (json) return out({ total: rows.length, items: shown });
      return out(null, shown.map((r) => `${r.key}  ${r.date}  ${usd(r.plan_usd, true).padStart(8)}  ${r.project.padEnd(12)}  ${r.title}${r.folder ? `  [${r.folder}]` : ""}`).join("\n") + `
${rows.length} items${rows.length > limit ? `, ${limit} shown` : ""}`);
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
      return out({ assigned: keys.length, project: p }, `${keys.length} \u2192 ${p === NONE ? "unassigned" : p}`);
    }
    case "split": {
      const c = loadConfig();
      const weights = Object.fromEntries(String(str(flags.weights) ?? "").split(",").filter(Boolean).map((w) => w.split("=")));
      const split = normalSplit(weights, (k) => needProject(c, k));
      if (!args.length) throw new Error('split <key...> --weights "A=60,B=40"');
      for (const k of args) {
        if (split) {
          c.splits[k] = split;
          delete c.assign[k];
        } else {
          delete c.splits[k];
          const one = Object.keys(weights)[0];
          if (one) c.assign[k] = needProject(c, one);
        }
      }
      writeJson("config.json", c);
      return out({ items: args.length, split }, `${args.length} \u2192 ${split ? splitLabel(split) : "one project"}`);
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
      return out({ folder: key, project: p }, `Every session in ${key} \u2192 ${p === NONE ? "unassigned (rule removed)" : p}`);
    }
    case "pay": {
      const c = loadConfig();
      const amount = Number(args[0]);
      if (!(amount > 0)) throw new Error("pay <amount>");
      const planPayer = c.accounts[0]?.payer;
      const party = str(flags.payer) ?? str(flags.party) ?? Object.keys(c.payers ?? {}).find((x) => x !== planPayer);
      if (!party) throw new Error("Set payers first (config --payer \u2026 --payer-of \u2026): a payment is one payer's toward the plan's payer.");
      const p = { id: `p${Date.now().toString(36)}`, date: str(flags.date) ?? dayOf(/* @__PURE__ */ new Date()), amount, party, ...str(flags.note) && { note: str(flags.note) } };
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
      const where = resolve(str(flags.out) ?? file(`report-${dayOf(/* @__PURE__ */ new Date())}.html`));
      mkdirSync(dirname(where), { recursive: true });
      writeFileSync(where, report(L));
      if (flags["no-open"] !== true) openFile(where);
      return out({ report: where }, `${summaryText(L)}

Report: ${where}`);
    }
    default:
      console.log(HELP);
  }
}
function openFile(p) {
  const [cmd, args] = process.platform === "win32" ? ["cmd", ["/c", "start", "", p]] : process.platform === "darwin" ? ["open", [p]] : ["xdg-open", [p]];
  try {
    spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: true }).unref();
  } catch {
  }
}
var esc = (s) => String(s ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
var PALETTE = ["#4f7cff", "#2bb8a6", "#e08a3c", "#c25ad6", "#7aa83a", "#d65a6e", "#3aa0d6", "#b8a12b"];
function report(L) {
  const { c } = L;
  const color = (p) => p === NONE ? "#9aa0a6" : PALETTE[c.projects.indexOf(p) % PALETTE.length];
  const billed = L.summaries.filter((p) => p.billed).reverse();
  const owed = ledgers(L);
  const valOf = (p, id) => id === NONE ? p.byProject[NONE].usd * (p.subUsd > 0 ? p.fee / p.subUsd : 0) : p.byProject[id].share;
  const legend = [...c.projects, NONE].map((p) => `<span class="lg"><i style="background:${color(p)}"></i>${esc(p === NONE ? "Unassigned" : p)}</span>`).join("");
  const periodRows = billed.map((p) => {
    const parts = [...c.projects, NONE].map((id) => ({ id, v: valOf(p, id) })).filter((x) => x.v > 5e-3);
    const total = parts.reduce((t, x) => t + x.v, 0) || 1;
    const bar = parts.map((x) => `<span title="${esc(x.id === NONE ? "Unassigned" : x.id)}: ${usd(x.v)}" style="flex:${x.v / total};background:${color(x.id)}"></span>`).join("");
    const cells = c.projects.map((id) => `<td class="n">${p.byProject[id].share > 5e-3 ? usd(p.byProject[id].share) : "\u2014"}</td>`).join("");
    return `<tr><td>${esc(p.label)}${p.current ? " <em>so far</em>" : ""}${p.fixed ? " <em>set by hand</em>" : ""}</td><td class="bar"><div>${bar}</div></td>${cells}<td class="n">${usd(p.fee)}</td></tr>`;
  }).join("");
  const ledgerHtml = owed.map(
    (l) => `<section><h2>${esc(l.party)} owes ${esc(L.acc.payer)}: ${usd(l.balance)}</h2><table><tr><th>Date</th><th>What</th><th class="n">Amount</th><th class="n">Balance</th></tr>${l.rows.map((r) => `<tr><td>${esc(r.date)}</td><td>${esc(r.label)}${r.running ? " <em>still running</em>" : ""}</td><td class="n">${usd(r.amount, true)}</td><td class="n">${usd(r.balance, true)}</td></tr>`).join("")}</table></section>`
  ).join("");
  const top = (proj) => L.items.filter((i) => i.project === proj || Boolean(i.split?.[proj])).sort((a, b) => L.planOf(b) - L.planOf(a)).slice(0, 12).map((i) => `<tr><td>${esc((i.end ?? i.start ?? "").slice(0, 10))}</td><td>${esc(i.title)}${i.estimated ? " <em>est.</em>" : ""}<div class="sub">${esc(i.folder ?? i.source)}</div></td><td>${esc(i.split ? splitLabel(i.split) : "")}</td><td class="n">${usd(L.planOf(i), true)}</td></tr>`).join("");
  const byProject = [...c.projects, NONE].map((p) => ({ p, rows: top(p) })).filter((x) => x.rows).map((x) => `<section><h3><i class="sw" style="background:${color(x.p)}"></i>${esc(x.p === NONE ? "Unassigned" : x.p)}</h3><table><tr><th>Last used</th><th>Session or chat</th><th>Split</th><th class="n">Plan share</th></tr>${x.rows}</table></section>`).join("");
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
<div class="meta">${esc(L.acc.name)} plan ${usd(L.acc.monthly, true)} a month from ${esc(L.acc.start)} \xB7 ${L.items.length} sessions and chats \xB7 read ${esc((L.scannedAt ?? "").slice(0, 16).replace("T", " "))} on ${esc(hostname())}${L.chats.importedAt ? ` \xB7 claude.ai chats estimated from an export of ${esc(L.chats.importedAt.slice(0, 10))}` : ""}</div>
<p class="meta">Each month's plan is split by what each project used, weighed at API list prices. Unassigned usage waits outside the split until it's assigned.</p>
${ledgerHtml}
<section><h2>The plan, by month</h2><div>${legend}</div><table><tr><th>Period</th><th>Split</th>${c.projects.map((p) => `<th class="n">${esc(p)}</th>`).join("")}<th class="n">Plan</th></tr>${periodRows}</table></section>
<h2>Where it went</h2>${byProject}
${L.assumed.length ? `<p class="meta">Prices assumed: ${esc(L.assumed.join(", "))}.</p>` : ""}
</main></body></html>`;
}
main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
