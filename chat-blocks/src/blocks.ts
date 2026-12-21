// Embedded chat blocks: something Claude puts in a conversation for the person
// to answer (pick an image, choose, confirm, fill in a few fields), drawn in
// one frame and answered with one value. A block is a tool call: Claude calls
// await_feedback (claude-kit's host) with a spec, the chat draws it, and the
// answer goes back as the call's result. The transcript keeps both, so a
// conversation read back draws every block as it was answered. No DOM and no
// Node here: the host, the screens and app pages all use these.

/** waiting: the call is open and the block answers it; answered: it has its answer; expired: it ended without one;
 *  shown: put up to look at (await_feedback with wait: false), nothing to answer, its call returned at once. */
export type BlockState = "waiting" | "answered" | "expired" | "shown";

/** The kinds every chat draws. An app page's kind is its ui:// address instead (with `app`). */
export const BUILT_IN = ["pick", "choice", "confirm", "form", "questions", "tally", "when", "stats"] as const;
export type BuiltInKind = (typeof BUILT_IN)[number];

/** Kinds that are only to look at (stats): put up and returned at once, whatever the call's `wait` says. */
export const DISPLAY_KINDS: readonly string[] = ["stats"];
export const isDisplayKind = (kind: string) => DISPLAY_KINDS.includes(kind);

/** Audio files a pick can offer (and a reply can play): by the end of the path or address, a query after it allowed. */
const AUDIO_REF = /\.(mp3|wav|ogg|oga|opus|m4a|aac|flac|weba)(\?[^\s)]*)?$/i;
export const isAudioRef = (ref: string) => AUDIO_REF.test(ref.trim());

/** An image (or audio file) to pick: a path, file:, data: or http(s) address, or a kept image's id. */
export interface PickImage {
  ref: string;
  /** What it is: its caption, and what the answer calls it. */
  alt?: string;
  /** Its file name, which Download starts from. */
  name?: string;
}
/** One carousel of a grouped pick: "Chair", its options. */
export interface PickGroup {
  label: string;
  images: PickImage[];
  /** Several may be picked in this group. */
  multi?: boolean;
}
/**
 * One carousel (`images`), or several (`groups`), picked one group at a time
 * and sent together with Submit. One carousel with one pick answers as Pick is
 * pressed; `multi` (several to pick) and groups wait for Submit.
 */
export interface PickProps {
  images?: PickImage[];
  /** The same list under another name, for audio files (.mp3, .wav…): each draws as a player with its Pick. An image list may mix them in. */
  audio?: PickImage[];
  groups?: PickGroup[];
  /** Several may be picked (answered as a list). For groups, every group's default. */
  multi?: boolean;
}

export interface ChoiceOption {
  label: string;
  description?: string;
  /** Other: the option carries a text box, and what's typed in it is the answer ("Other: …"). Any option labelled Other… is one. */
  other?: true;
}
export interface ChoiceProps {
  options: ChoiceOption[];
  /** Several may be chosen (answered as a list of labels). */
  multi?: boolean;
  /** false leaves out the Other option every choice otherwise ends with. */
  other?: false;
}

export interface ConfirmProps {
  /** The yes button: "Go ahead". */
  yes?: string;
  /** The no button: "Not now". */
  no?: string;
  /** Yes does something hard to undo: it's drawn as a warning. */
  danger?: boolean;
}

export type FieldType = "text" | "textarea" | "number" | "select" | "checkbox";
export interface FormField {
  name: string;
  label?: string;
  type?: FieldType;
  /** A select's choices. */
  options?: string[];
  required?: boolean;
  placeholder?: string;
  /** What it starts with. */
  value?: string | number | boolean;
}
export interface FormProps {
  fields: FormField[];
  /** The submit button: "Save". */
  submit?: string;
}

/** Claude Code's AskUserQuestion: one to four questions, each with its options. */
export interface Question {
  question: string;
  /** A short tag: "Library". */
  header?: string;
  options: ChoiceOption[];
  multiSelect?: boolean;
}
export interface QuestionsProps {
  questions: Question[];
}

/** One number to log: a stepper with its unit, the last value and the change from it. */
export interface TallyRow {
  /** Its key in the answer. */
  name: string;
  label?: string;
  /** "lb", "reps", "min", "mi". */
  unit?: string;
  /** What it starts at: else `last`, else `min`, else 0. */
  value?: number;
  /** The value last time, shown with the change from it. */
  last?: number;
  /** What one press adds (1). */
  step?: number;
  min?: number;
  max?: number;
  /** The goal, shown as "of 10". */
  target?: number;
  /** Rows with the same group sit on one line under it ("Set 1": reps and weight). */
  group?: string;
}
export interface TallyProps {
  rows: TallyRow[];
  /** The submit button: "Log it". */
  submit?: string;
}

/** A day marked on a when block's calendar. */
export interface WhenMark {
  /** YYYY-MM-DD. */
  date: string;
  /** What's on it: "Drop", "Busy", "Legs". */
  label?: string;
  tone?: "good" | "warn" | "busy" | "info";
  /** It can't be picked. */
  off?: boolean;
}
/** Days on a calendar to pick from, and a time on the day when `times` are given. */
export interface WhenProps {
  /** First day shown, YYYY-MM-DD (today). */
  from?: string;
  /** Last day shown (four weeks on from `from`), at most 93 days on. */
  to?: string;
  /** The weekdays that can be picked, 0 Sunday to 6 Saturday (every one): [5] for Fridays only. */
  days?: number[];
  marks?: WhenMark[];
  /** Times of day to pick after the day, "HH:MM" in 24 hours. */
  times?: string[];
  /** The day suggested, picked to start with (a list with multi). */
  value?: string | string[];
  /** Several days (answered as a list). */
  multi?: boolean;
  /** 0 starts weeks on Sunday (the default), 1 on Monday. */
  weekStart?: 0 | 1;
  submit?: string;
}

/** A figure in a stats block: the number, its change, a line or a sparkline. */
export interface StatTile {
  label: string;
  value: number | string;
  unit?: string;
  /** The change, signed: +3, -1.5. */
  delta?: number;
  /** Which way is good for the change ("up"). */
  good?: "up" | "down";
  /** A line under it: "best 41 days", "this week". */
  sub?: string;
  /** Recent values, oldest first, drawn as a sparkline. */
  spark?: number[];
}
export interface StatBars {
  title?: string;
  unit?: string;
  /** A line across the bars at the goal. */
  target?: number;
  items: { label: string; value: number }[];
}
export interface StatHeatmap {
  title?: string;
  unit?: string;
  /** Values by day (YYYY-MM-DD); a day left out is nothing. */
  days: Record<string, number>;
  /** The range drawn (the first and last days given). */
  from?: string;
  to?: string;
  /** The value that's fully lit (the highest given). */
  max?: number;
}
/** Figures to look at: tiles, a bar series and a calendar heatmap, any of them. Shown, never asked. */
export interface StatsProps {
  tiles?: StatTile[];
  bars?: StatBars;
  heatmap?: StatHeatmap;
  /** A line under it all. */
  note?: string;
}

/** What Claude asks for: a kind, the words around it and the kind's props. */
export interface BlockSpec {
  /** pick, choice, confirm, form (questions is AskUserQuestion's), a kind a screen registered, or an app page's ui:// address. */
  kind: string;
  title?: string;
  /** A line or two under the title. */
  body?: string;
  props?: Record<string, unknown>;
  /** The MCP server (as Claude Code names it) whose ui:// page draws the block, when `kind` is that address. */
  app?: string;
}

/** How a block was answered: with the block itself (`value`), or in words in the chat's box (`text`). */
export interface BlockAnswer {
  /** pick { index, ref, alt } (a list with multi); choice a label (a list with multi); confirm true or false; form its fields by name; questions the answers by question; an app page what it sent. */
  value?: unknown;
  /** Typed in the chat's box instead. */
  text?: string;
  /** In words, for Claude and for the chat: "Picked 2 of 4: the misty harbor (D:\renders\harbor.png)". */
  said: string;
}

/** A block in a conversation. */
export interface ChatBlock extends BlockSpec {
  /** The tool call's id. */
  id: string;
  state: BlockState;
  answer?: BlockAnswer;
  /** Why it expired: "No answer after 10 minutes", "Ben stopped the turn". */
  reason?: string;
}

/** What a screen or app page sends as the answer: its value, or words. */
export type RawAnswer = { value?: unknown; text?: string };

/* ------------------------------------------------------------- checking */

const MAX_IMAGES = 24;
const MAX_GROUPS = 20;
const MAX_OPTIONS = 12;
const MAX_FIELDS = 12;
const MAX_TALLY = 24;
const FIELD_TYPES: readonly FieldType[] = ["text", "textarea", "number", "select", "checkbox"];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

function list(v: unknown, what: string, max: number): unknown[] {
  if (!Array.isArray(v) || !v.length) throw new Error(`${what}: give at least one.`);
  if (v.length > max) throw new Error(`${what}: at most ${max}.`);
  return v;
}

function image(v: unknown, i: number): PickImage {
  if (typeof v === "string" && v.trim()) return { ref: v.trim() };
  const ref = isObj(v) ? str(v.ref) ?? str(v.path) ?? str(v.src) ?? str(v.url) : undefined;
  if (!ref || !isObj(v)) throw new Error(`images[${i}]: needs a ref (a path, an address or an image id; audio: a file path or address).`);
  return { ref, alt: str(v.alt) ?? str(v.caption), name: str(v.name) };
}

/** An Other option: one labelled Other… ("Other", "Other (I'll describe it)"), whose text box is the answer. */
export const isOther = (label: string) => /^other\b/i.test(label.trim());
/** The Other option a choice or question ends with when it doesn't have one. */
export const OTHER_OPTION: ChoiceOption = { label: "Other", description: "Something else: type it here", other: true };
/** An Other answer: "Other: make it blue". */
export const otherWords = (text: string) => `Other: ${text.trim()}`;

function option(v: unknown, i: number, what = "options"): ChoiceOption {
  if (typeof v === "string" && v.trim()) return isOther(v) ? { label: v.trim(), other: true } : { label: v.trim() };
  const label = isObj(v) ? str(v.label) : undefined;
  if (!label || !isObj(v)) throw new Error(`${what}[${i}]: needs a label.`);
  return { label, description: str(v.description), other: v.other === true || isOther(label) || undefined };
}

/** Options with an Other at the end: the one given (moved last), or OTHER_OPTION. */
function withOther(options: ChoiceOption[]): ChoiceOption[] {
  const other = options.find((o) => o.other);
  return [...options.filter((o) => !o.other), other ?? OTHER_OPTION];
}

/* Days: YYYY-MM-DD, worked out in UTC so no time zone moves one. */

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MAX_WHEN_DAYS = 93;
const MAX_HEAT_DAYS = 371;

/** A YYYY-MM-DD that's a real day. */
export function isDay(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const m = DAY.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}
const dayMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
/** The day `n` days on from `iso`. */
export const addDays = (iso: string, n: number) => new Date(dayMs(iso) + n * 86400000).toISOString().slice(0, 10);
/** Days from `a` to `b` (negative when b is earlier). */
export const daysBetween = (a: string, b: string) => Math.round((dayMs(b) - dayMs(a)) / 86400000);
/** 0 Sunday to 6 Saturday. */
export const weekdayOf = (iso: string) => new Date(dayMs(iso)).getUTCDay();
/** "Fri Dec 4", with the year when it isn't `thisYear`'s. */
export function dayWords(iso: string, thisYear?: number): string {
  const d = new Date(dayMs(iso));
  const y = d.getUTCFullYear();
  return `${WEEKDAYS[d.getUTCDay()]} ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}${thisYear !== undefined && y !== thisYear ? `, ${y}` : ""}`;
}
/** "18:30" as "6:30 PM". */
export function timeWords(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
/** Today on this machine, YYYY-MM-DD. */
export function today(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const normTime = (t: string) => {
  const m = TIME.exec(t.trim());
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : undefined;
};

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined);
/** A number without float noise: 0.1 + 0.2 as 0.3. */
export const tidyNumber = (n: number) => Math.round(n * 1000) / 1000;

function tallyRow(v: unknown, i: number): TallyRow {
  if (!isObj(v) || !str(v.name)) throw new Error(`rows[${i}]: needs a name.`);
  const r = drop({ name: str(v.name)!, label: str(v.label), unit: str(v.unit), value: num(v.value), last: num(v.last), step: num(v.step), min: num(v.min), max: num(v.max), target: num(v.target), group: str(v.group) });
  if (r.step !== undefined && r.step <= 0) throw new Error(`rows[${i}].step: more than 0.`);
  if (r.min !== undefined && r.max !== undefined && r.min > r.max) throw new Error(`rows[${i}]: min is over max.`);
  return r;
}

function whenMark(v: unknown, i: number): WhenMark {
  if (!isObj(v) || !isDay(v.date)) throw new Error(`marks[${i}]: needs a date (YYYY-MM-DD).`);
  const tone = str(v.tone) as WhenMark["tone"];
  if (tone && !["good", "warn", "busy", "info"].includes(tone)) throw new Error(`marks[${i}].tone: good, warn, busy or info.`);
  return drop({ date: v.date, label: str(v.label), tone, off: v.off === true || undefined });
}

function statTile(v: unknown, i: number): StatTile {
  if (!isObj(v) || !str(v.label)) throw new Error(`tiles[${i}]: needs a label.`);
  const value = typeof v.value === "number" && Number.isFinite(v.value) ? v.value : str(v.value);
  if (value === undefined) throw new Error(`tiles[${i}]: needs a value.`);
  const good = str(v.good);
  if (good && good !== "up" && good !== "down") throw new Error(`tiles[${i}].good: up or down.`);
  const spark = Array.isArray(v.spark) ? v.spark.map(num).filter((n): n is number => n !== undefined).slice(-90) : undefined;
  return drop({ label: str(v.label)!, value, unit: str(v.unit), delta: num(v.delta), good: good as StatTile["good"], sub: str(v.sub), spark: spark && spark.length > 1 ? spark : undefined });
}

function statBars(v: unknown): StatBars {
  const o = Array.isArray(v) ? { items: v } : isObj(v) ? v : {};
  const items = list(o.items, "bars.items", 60).map((x, i) => {
    const value = isObj(x) ? num(x.value) : undefined;
    if (!isObj(x) || !str(x.label) || value === undefined) throw new Error(`bars.items[${i}]: needs a label and a value.`);
    return { label: str(x.label)!, value };
  });
  return drop({ title: str(o.title), unit: str(o.unit), target: num(o.target), items });
}

function statHeatmap(v: unknown): StatHeatmap {
  if (!isObj(v)) throw new Error("heatmap: needs days.");
  const days: Record<string, number> = {};
  const entries = Array.isArray(v.days) ? v.days.map((d) => (isObj(d) ? [d.date, d.value] : [])) : isObj(v.days) ? Object.entries(v.days) : [];
  for (const [d, n] of entries) if (isDay(d) && num(n) !== undefined) days[d] = num(n)!;
  const given = Object.keys(days).sort();
  const from = isDay(v.from) ? v.from : given[0];
  const to = isDay(v.to) ? v.to : given.at(-1);
  if (!from || !to) throw new Error("heatmap: needs days with values ({\"2026-11-02\": 1}), or from and to.");
  if (daysBetween(from, to) < 0) throw new Error("heatmap: from is after to.");
  if (daysBetween(from, to) >= MAX_HEAT_DAYS) throw new Error(`heatmap: at most ${MAX_HEAT_DAYS} days.`);
  return drop({ title: str(v.title), unit: str(v.unit), days, from, to, max: num(v.max) });
}

function field(v: unknown, i: number): FormField {
  if (!isObj(v) || !str(v.name)) throw new Error(`fields[${i}]: needs a name.`);
  const type = (str(v.type) ?? "text") as FieldType;
  if (!FIELD_TYPES.includes(type)) throw new Error(`fields[${i}].type: one of ${FIELD_TYPES.join(", ")}.`);
  const options = Array.isArray(v.options) ? v.options.filter((o): o is string => typeof o === "string") : undefined;
  if (type === "select" && !options?.length) throw new Error(`fields[${i}]: a select needs options.`);
  const value = typeof v.value === "string" || typeof v.value === "number" || typeof v.value === "boolean" ? v.value : undefined;
  return { name: str(v.name)!, label: str(v.label), type, options, required: v.required === true || undefined, placeholder: str(v.placeholder), value };
}

const drop = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

/** A kind's props, checked and tidied (strings for images or options become objects). Throws what's wrong, in words Claude can act on. */
export function checkProps(kind: string, props: unknown): Record<string, unknown> {
  const p = isObj(props) ? props : {};
  switch (kind) {
    case "pick": {
      const multi = p.multi === true || undefined;
      if (p.groups === undefined) return drop({ images: list(p.images ?? p.audio, p.images === undefined && p.audio !== undefined ? "audio" : "images", MAX_IMAGES).map(image).map(drop), multi });
      const groups = list(p.groups, "groups", MAX_GROUPS).map((g, i) => {
        if (!isObj(g)) throw new Error(`groups[${i}]: needs a label and images.`);
        return drop({ label: str(g.label) ?? str(g.title) ?? `Group ${i + 1}`, images: list(g.images ?? g.audio, `groups[${i}].images`, MAX_IMAGES).map(image).map(drop), multi: g.multi === true ? true : g.multi === false ? undefined : multi });
      });
      return { groups };
    }
    case "choice": {
      const options = list(p.options, "options", MAX_OPTIONS).map((o, i) => drop(option(o, i)));
      // Every choice ends with an Other that takes words (Ben, Nov 19 and 29 2026), unless other: false.
      return drop({ options: p.other === false ? options.filter((o) => !o.other) : withOther(options), multi: p.multi === true || undefined, other: p.other === false ? (false as const) : undefined });
    }
    case "confirm":
      return drop({ yes: str(p.yes), no: str(p.no), danger: p.danger === true || undefined });
    case "form":
      return drop({ fields: list(p.fields, "fields", MAX_FIELDS).map((f, i) => drop(field(f, i) as unknown as Record<string, unknown>)), submit: str(p.submit) });
    case "questions":
      return {
        questions: list(p.questions, "questions", 4).map((q, i) => {
          if (!isObj(q) || !str(q.question)) throw new Error(`questions[${i}]: needs a question.`);
          // Claude Code's AskUserQuestion always lets the person answer Other in words: here it's an option with its own box.
          return drop({ question: str(q.question)!, header: str(q.header), options: withOther(list(q.options, `questions[${i}].options`, MAX_OPTIONS).map((o, j) => drop(option(o, j, `questions[${i}].options`)))), multiSelect: q.multiSelect === true || undefined });
        }),
      };
    case "tally": {
      const rows = list(p.rows, "rows", MAX_TALLY).map(tallyRow);
      const names = new Set<string>();
      for (const r of rows) {
        if (names.has(r.name)) throw new Error(`rows: two are named ${r.name}.`);
        names.add(r.name);
      }
      return drop({ rows, submit: str(p.submit) });
    }
    case "when": {
      if (p.from !== undefined && !isDay(p.from)) throw new Error("from: a day, YYYY-MM-DD.");
      if (p.to !== undefined && !isDay(p.to)) throw new Error("to: a day, YYYY-MM-DD.");
      if (isDay(p.from) && isDay(p.to)) {
        const span = daysBetween(p.from, p.to);
        if (span < 0) throw new Error("to is before from.");
        if (span >= MAX_WHEN_DAYS) throw new Error(`from to to: at most ${MAX_WHEN_DAYS} days.`);
      }
      const days = Array.isArray(p.days) ? [...new Set(p.days.filter((d): d is number => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6))].sort() : undefined;
      if (Array.isArray(p.days) && !days?.length) throw new Error("days: weekdays 0 (Sunday) to 6 (Saturday).");
      const times = Array.isArray(p.times)
        ? p.times.map((t, i) => {
            const hhmm = typeof t === "string" ? normTime(t) : undefined;
            if (!hhmm) throw new Error(`times[${i}]: HH:MM, in 24 hours.`);
            return hhmm;
          })
        : undefined;
      if (times && (!times.length || times.length > 16)) throw new Error("times: 1 to 16 of them.");
      const value = Array.isArray(p.value) ? p.value.filter(isDay) : isDay(p.value) ? p.value : undefined;
      return drop({
        from: isDay(p.from) ? p.from : undefined,
        to: isDay(p.to) ? p.to : undefined,
        days: days && days.length < 7 ? days : undefined,
        marks: p.marks === undefined ? undefined : list(p.marks, "marks", 120).map(whenMark),
        times: times ? [...new Set(times)] : undefined,
        value: Array.isArray(value) && !value.length ? undefined : value,
        multi: p.multi === true || undefined,
        weekStart: p.weekStart === 1 ? (1 as const) : undefined,
        submit: str(p.submit),
      });
    }
    case "stats": {
      const tiles = p.tiles === undefined ? undefined : list(p.tiles, "tiles", 8).map(statTile);
      const bars = p.bars === undefined ? undefined : statBars(p.bars);
      const heatmap = p.heatmap === undefined ? undefined : statHeatmap(p.heatmap);
      if (!tiles && !bars && !heatmap) throw new Error("stats: give tiles, bars or a heatmap.");
      return drop({ tiles, bars, heatmap, note: str(p.note) });
    }
    default:
      return p;
  }
}

/** A spec from Claude, checked: a known kind with good props, or an app page (a ui:// kind with its app). Throws what's wrong. */
export function checkSpec(input: unknown): BlockSpec {
  if (!isObj(input)) throw new Error("A block needs a kind.");
  const kind = str(input.kind);
  if (!kind) throw new Error("A block needs a kind: pick, choice, confirm, form, tally, when or stats, or an app page's ui:// address with its app.");
  const app = str(input.app);
  if (kind.startsWith("ui://") && !app) throw new Error(`${kind}: say which app (MCP server) serves it.`);
  if (!kind.startsWith("ui://") && !/^[a-z][\w.-]*$/i.test(kind)) throw new Error(`${kind}: not a kind. Use pick, choice, confirm, form, tally, when or stats, or an app page's ui:// address.`);
  return drop({ kind, title: str(input.title), body: str(input.body), props: checkProps(kind, input.props), app });
}

/* ---------------------------------------------------------------- words */

/** "Picked 2 of 4: the misty harbor (D:\renders\harbor.png)". An image written in as data: goes without its address. */
export function pickWords(images: readonly PickImage[], at: number): string {
  const p = images[at];
  const alt = p.alt?.trim();
  const ref = /^data:/i.test(p.ref) ? "" : ` (${p.ref})`;
  return `Picked ${at + 1} of ${images.length}${alt ? `: ${alt}` : ""}${ref}`;
}

/** A number with its unit: "185 lb", "8". */
export const withUnit = (n: number | string, unit?: string) => (unit ? `${n} ${unit}` : String(n));
/** The change from last time: "+5", "-2.5", "±0". */
export const signed = (n: number) => (n > 0 ? `+${tidyNumber(n)}` : n < 0 ? `-${tidyNumber(-n)}` : "±0");

/** A tally row logged, in words: "Set 1 · Weight: 185 lb (+5 from 180)", "Drinks: 2 of 10". */
export function tallyWords(r: TallyRow, n: number): string {
  const label = `${r.group ? `${r.group} · ` : ""}${r.label ?? r.name}`;
  const of = r.target !== undefined ? ` of ${withUnit(r.target, r.unit)}` : "";
  const was = r.last !== undefined && r.last !== n ? ` (${signed(n - r.last)} from ${r.last})` : "";
  return `${label}: ${r.target !== undefined ? n : withUnit(n, r.unit)}${of}${was}`;
}

const quote = (s: string) => `"${s}"`;
/** Questions' answers in words: "Which library? → dayjs", a line each. */
export const questionWords = (answers: Record<string, string>) =>
  Object.entries(answers)
    .map(([q, a]) => `${q} → ${a}`)
    .join("\n");
/** One image of several picked: "the misty harbor (D:\x.png)", or "#2 (D:\y.png)" when it has no caption. */
const itemWords = (images: readonly PickImage[], at: number) => {
  const p = images[at];
  return `${p.alt?.trim() || `#${at + 1}`}${/^data:/i.test(p.ref) ? "" : ` (${p.ref})`}`;
};
const shown = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));

/**
 * A screen's or page's answer, checked against the block, with what it says
 * in words. Words typed in the chat's box answer any block. Throws when the
 * value doesn't fit (a pick out of range, a choice that isn't offered, a
 * required field left empty).
 */
export function answerFor(spec: BlockSpec, raw: RawAnswer): BlockAnswer {
  const text = typeof raw.text === "string" ? raw.text.trim() : "";
  if (raw.value === undefined) {
    if (!text) throw new Error("An answer needs a value or words.");
    return { text, said: `Answered in words instead: ${quote(text)}` };
  }
  const v = raw.value;
  const p = (spec.props ?? {}) as Record<string, unknown>;
  switch (spec.kind) {
    case "pick": {
      if (Array.isArray(p.groups)) return groupAnswer(p.groups as PickGroup[], v);
      const images = (p.images as PickImage[] | undefined) ?? [];
      const one = (x: unknown) => {
        const at = typeof x === "number" ? x : isObj(x) && typeof x.index === "number" ? x.index : -1;
        if (!Number.isInteger(at) || !images[at]) throw new Error(`No image ${at + 1} to pick.`);
        return { index: at, ref: images[at].ref, ...(images[at].alt ? { alt: images[at].alt } : {}) };
      };
      if (p.multi) {
        const picks = (Array.isArray(v) ? v : [v]).map(one);
        if (!picks.length) throw new Error("Pick at least one.");
        const words = picks.map((x) => itemWords(images, x.index));
        return { value: picks, said: `Picked ${picks.map((x) => x.index + 1).join(", ")} of ${images.length}: ${words.join("; ")}` };
      }
      const pick = one(Array.isArray(v) ? v[0] : v);
      return { value: pick, said: pickWords(images, pick.index) };
    }
    case "choice": {
      const options = (p.options as ChoiceOption[] | undefined) ?? [];
      const labels = options.map((o) => o.label);
      const other = options.some((o) => o.other);
      // Other's words come as { other: "…" } (or already "Other: …"); an Other picked without words is refused.
      const picked = (Array.isArray(v) ? v : [v]).map((x) => {
        const label = typeof x === "number" ? labels[x] : x;
        if (isObj(label) && typeof label.other === "string") {
          if (!other) throw new Error("This choice has no Other.");
          if (!label.other.trim()) throw new Error("Say what Other is.");
          return otherWords(label.other);
        }
        if (typeof label === "string" && other && /^other:\s*\S/i.test(label)) return otherWords(label.replace(/^other:\s*/i, ""));
        if (typeof label === "string" && options.find((o) => o.label === label)?.other) throw new Error("Say what Other is.");
        if (typeof label !== "string" || !labels.includes(label)) throw new Error(`${shown(label)} isn't one of the options.`);
        return label;
      });
      if (!picked.length) throw new Error("Choose at least one.");
      return p.multi ? { value: picked, said: `Chose ${picked.map((x) => quote(x)).join(", ")}` } : { value: picked[0], said: `Chose ${quote(picked[0])}` };
    }
    case "confirm": {
      if (typeof v !== "boolean") throw new Error("A confirm is answered true or false.");
      const word = v ? ((p.yes as string | undefined) ?? "Yes") : ((p.no as string | undefined) ?? "No");
      return { value: v, said: `${v ? "Yes" : "No"}: ${quote(word)}` };
    }
    case "form": {
      if (!isObj(v)) throw new Error("A form is answered with its fields by name.");
      const fields = (p.fields as FormField[] | undefined) ?? [];
      const out: Record<string, string | number | boolean> = {};
      for (const f of fields) {
        const x = v[f.name];
        const empty = x === undefined || x === null || x === "";
        if (f.required && (empty || (f.type === "checkbox" && x !== true))) throw new Error(`${f.label ?? f.name} is needed.`);
        if (empty) continue;
        if (f.type === "number") {
          const n = typeof x === "number" ? x : Number(x);
          if (!Number.isFinite(n)) throw new Error(`${f.label ?? f.name} has to be a number.`);
          out[f.name] = n;
        } else if (f.type === "checkbox") out[f.name] = x === true;
        else if (f.type === "select" && f.options?.some(isOther) && /^other:\s*\S/i.test(String(x))) out[f.name] = otherWords(String(x).replace(/^other:\s*/i, ""));
        else if (f.type === "select" && isObj(x) && typeof x.other === "string" && x.other.trim() && f.options?.some(isOther)) out[f.name] = otherWords(x.other);
        else if (f.type === "select" && isOther(String(x)) && f.options?.includes(String(x))) throw new Error(`${f.label ?? f.name}: say what Other is.`);
        else if (f.type === "select" && !f.options?.includes(String(x))) throw new Error(`${f.label ?? f.name}: ${shown(x)} isn't one of its choices.`);
        else out[f.name] = String(x);
      }
      const said = fields.filter((f) => f.name in out).map((f) => `${f.label ?? f.name}: ${shown(out[f.name])}`);
      return { value: out, said: said.length ? said.join("; ") : "Sent the form empty" };
    }
    case "questions": {
      if (!isObj(v)) throw new Error("Questions are answered by question.");
      const qs = (p.questions as Question[] | undefined) ?? [];
      const out: Record<string, string> = {};
      for (const q of qs) {
        const x = v[q.question];
        const a = Array.isArray(x) ? x.filter((s) => typeof s === "string").join(", ") : typeof x === "string" ? x.trim() : "";
        if (a) out[q.question] = a;
      }
      if (!Object.keys(out).length) throw new Error("Answer at least one question.");
      return { value: out, said: questionWords(out) };
    }
    case "tally": {
      if (!isObj(v)) throw new Error("A tally is answered with its rows' numbers by name.");
      const rows = (p.rows as TallyRow[] | undefined) ?? [];
      const out: Record<string, number> = {};
      const said: string[] = [];
      for (const r of rows) {
        if (v[r.name] === undefined || v[r.name] === null || v[r.name] === "") continue;
        const n = num(v[r.name]);
        const label = r.label ?? r.name;
        if (n === undefined) throw new Error(`${label} has to be a number.`);
        if (r.min !== undefined && n < r.min) throw new Error(`${label}: at least ${r.min}.`);
        if (r.max !== undefined && n > r.max) throw new Error(`${label}: at most ${r.max}.`);
        out[r.name] = tidyNumber(n);
        said.push(tallyWords(r, out[r.name]));
      }
      if (!said.length) throw new Error("Log at least one number.");
      return { value: out, said: said.join("; ") };
    }
    case "when": {
      const w = p as WhenProps;
      const one = (x: unknown) => {
        const date = typeof x === "string" ? x : isObj(x) ? x.date : undefined;
        const time = isObj(x) && typeof x.time === "string" ? normTime(x.time) : undefined;
        if (!isDay(date)) throw new Error(`${shown(x)}: a day is YYYY-MM-DD.`);
        if (w.from && daysBetween(w.from, date) < 0) throw new Error(`${dayWords(date)} is before the first day.`);
        if (w.to && daysBetween(date, w.to) < 0) throw new Error(`${dayWords(date)} is after the last day.`);
        if (w.days && !w.days.includes(weekdayOf(date))) throw new Error(`${dayWords(date)} isn't one of the days that can be picked.`);
        if (w.marks?.some((m) => m.date === date && m.off)) throw new Error(`${dayWords(date)} can't be picked.`);
        if (w.times && !time) throw new Error(`${dayWords(date)}: pick a time too.`);
        if (time && w.times && !w.times.includes(time)) throw new Error(`${timeWords(time)} isn't one of the times.`);
        return time ? { date, time } : date;
      };
      const all = (Array.isArray(v) ? v : [v]).map(one);
      if (!all.length) throw new Error("Pick a day.");
      const words = (x: string | { date: string; time: string }) => (typeof x === "string" ? dayWords(x) : `${dayWords(x.date)} at ${timeWords(x.time)}`);
      if (!w.multi) return { value: all[0], said: `Chose ${words(all[0])}` };
      const sorted = [...all].sort((a, b) => (typeof a === "string" ? a : a.date + a.time).localeCompare(typeof b === "string" ? b : b.date + b.time));
      return { value: sorted, said: `Chose ${sorted.length === 1 ? "1 day" : `${sorted.length} days`}: ${sorted.map(words).join(", ")}` };
    }
    case "stats":
      throw new Error("Stats are only to look at: there's nothing to answer.");
    default:
      // A registered kind or an app page: its value as it sent it, and words it gave or else the value.
      return { value: v, ...(text ? { text } : {}), said: text || (typeof v === "string" ? v : `Answered: ${JSON.stringify(v)}`) };
  }
}

type GroupPick = { index: number; ref: string; alt?: string };

/** Where a pick value points: an index, or { index }. */
const indexOf = (x: unknown) => (typeof x === "number" ? x : isObj(x) && typeof x.index === "number" ? x.index : -1);

/**
 * A grouped pick's answer: one entry per group, in order (an index, a list of
 * them for a multi group, or null to skip it). Answered as each group's picks
 * by label, skipped groups said as skipped; at least one group has to be picked.
 */
function groupAnswer(groups: readonly PickGroup[], v: unknown): BlockAnswer {
  if (!Array.isArray(v) || v.length !== groups.length) throw new Error(`A grouped pick is answered with one entry per group (${groups.length}).`);
  type Entry = { group: string; picks: GroupPick[] } | ({ group: string } & GroupPick) | { group: string; skipped: true };
  const value = groups.map((g, gi): Entry => {
    const raw = v[gi];
    const at = (raw === null || raw === undefined ? [] : Array.isArray(raw) ? raw : [raw]).map(indexOf);
    for (const i of at) if (!Number.isInteger(i) || !g.images[i]) throw new Error(`${g.label}: no image ${i + 1} to pick.`);
    if (!g.multi && at.length > 1) throw new Error(`${g.label}: pick one.`);
    const picks = at.map((i) => ({ index: i, ref: g.images[i].ref, ...(g.images[i].alt ? { alt: g.images[i].alt } : {}) }));
    return g.multi ? { group: g.label, picks } : picks.length ? { group: g.label, ...picks[0] } : { group: g.label, skipped: true as const };
  });
  const picked = (e: (typeof value)[number]) => ("picks" in e ? e.picks.length > 0 : !("skipped" in e));
  if (!value.some(picked)) throw new Error("Pick from at least one group.");
  const said = groups.map((g, gi) => {
    const e = value[gi];
    const at = "picks" in e ? e.picks.map((x) => x.index) : "index" in e ? [e.index] : [];
    if (!at.length) return `${g.label}: skipped`;
    return `${g.label}: ${at.map((i) => pickWords(g.images, i).replace(/^Picked/, "picked")).join("; ")}`;
  });
  return { value, said: said.join("\n") };
}

/* -------------------------------------------------------------- results */

/** What a block's tool call returns to Claude, as JSON text: its answer, why it ended without one, or that it's up to look at. */
export type BlockOutcome = { answered: true; value?: unknown; text?: string; said: string } | { expired: true; reason: string } | { shown: true };

export const outcomeOf = (a: BlockAnswer): BlockOutcome => drop({ answered: true as const, value: a.value, text: a.text, said: a.said });
export const expiredOutcome = (reason: string): BlockOutcome => ({ expired: true, reason });
export const shownOutcome: BlockOutcome = { shown: true };
export const outcomeText = (o: BlockOutcome) => JSON.stringify(o);

/** A block call's result read back (a transcript, a tool row): answered, expired, or not one of ours. */
export function readOutcome(text: string | undefined): BlockOutcome | undefined {
  const t = text?.trim();
  if (!t?.startsWith("{")) return undefined;
  try {
    const o = JSON.parse(t) as Record<string, unknown>;
    if (o.answered === true && typeof o.said === "string") return drop({ answered: true as const, value: o.value, text: typeof o.text === "string" ? o.text : undefined, said: o.said });
    if (o.expired === true) return { expired: true, reason: typeof o.reason === "string" ? o.reason : "It ended without an answer." };
    if (o.shown === true) return shownOutcome;
  } catch {
    // Not JSON: not a block's result.
  }
  return undefined;
}

/** A block with its outcome on it. */
export function settled(block: ChatBlock, o: BlockOutcome): ChatBlock {
  if ("expired" in o) return { ...block, state: "expired", reason: o.reason, answer: undefined };
  if ("shown" in o) return { ...block, state: "shown", reason: undefined, answer: undefined };
  return { ...block, state: "answered", reason: undefined, answer: drop({ value: o.value, text: o.text, said: o.said }) };
}
