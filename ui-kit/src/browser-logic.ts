// The DataBrowser's decisions as plain functions (no DOM, no React), tested on their own in
// browser-logic.test.ts: what a filter keeps, what a quick search finds, the order several sorts
// put rows in, how rows fall into groups and what each group adds up to, where a dragged column
// or row lands, which rows a shift-click selects, where the arrow keys go, and how a saved view
// is checked against the columns a browser has today.

import { addDaysIso, dateToIso, isoToDate, sortRowsBy, type SortDir, type SortValue } from "./logic.js";

/* ------------------------------------------------------------------ kinds */

/** What a column holds, which decides its filter's operators and how it groups. */
export type FieldKind = "text" | "number" | "date" | "enum" | "boolean";

/** A cell's plain value: what filters, search, grouping and totals read (never a React node). */
export type CellValue = string | number | boolean | Date | null | undefined | readonly string[];

export interface SortSpec {
  id: string;
  dir: SortDir;
}

/** Blank: null, undefined, "", NaN, an invalid date or an empty list. */
export function isBlank(v: CellValue): boolean {
  if (v === null || v === undefined || v === "") return true;
  if (typeof v === "number") return Number.isNaN(v);
  if (v instanceof Date) return Number.isNaN(v.getTime());
  if (Array.isArray(v)) return v.length === 0;
  return false;
}

/** "1,200", "$29.43", " 7 " → a number; anything else (or blank) → null. */
export function parseNumber(v: CellValue): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.getTime();
  if (typeof v !== "string") return null;
  const s = v.replace(/[,\s$€£%]/g, "").replace(/^−/, "-");
  if (!s || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const dayRe = /^(\d{4})-(\d{2})-(\d{2})/;

/** A value as an ISO day (yyyy-mm-dd): an ISO date or date-time keeps its own day, a Date or a timestamp is read locally. */
export function toDay(v: CellValue): string | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : dateToIso(v);
  if (typeof v === "number") return Number.isFinite(v) ? dateToIso(new Date(v)) : null;
  if (typeof v !== "string") return null;
  const s = v.trim();
  const m = dayRe.exec(s);
  if (m) return dateToIso(isoToDate(m[0])) === m[0] ? m[0] : null;
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : dateToIso(new Date(t));
}

/** Lower case, accents off, spaces squeezed: what a search compares. */
export function normalizeText(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** A value as one line of text (a list joined with ", ", a date as its ISO day, yes or no). */
export function plainText(v: CellValue): string {
  if (isBlank(v)) return "";
  if (Array.isArray(v)) return v.join(", ");
  if (v instanceof Date) return dateToIso(v);
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return String(v);
}

/** The kind most values look like: numbers, yes/no, dates (Date or ISO day), lists (enum), else text. */
export function inferKind(values: readonly CellValue[]): FieldKind {
  for (const v of values) {
    if (isBlank(v)) continue;
    if (typeof v === "number") return "number";
    if (typeof v === "boolean") return "boolean";
    if (v instanceof Date) return "date";
    if (Array.isArray(v)) return "enum";
    if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(v)) return "date";
    return "text";
  }
  return "text";
}

/** Every different value, once (a list's items one by one), in reading order. */
export function distinctValues(values: readonly CellValue[]): string[] {
  const seen = new Map<string, string>();
  for (const v of values) {
    if (isBlank(v)) continue;
    for (const one of Array.isArray(v) ? v : [v]) {
      const s = plainText(one as CellValue);
      if (s && !seen.has(s.toLowerCase())) seen.set(s.toLowerCase(), s);
    }
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
}

/* ---------------------------------------------------------------- filters */

export type FilterOp =
  | "contains"
  | "notContains"
  | "is"
  | "isNot"
  | "startsWith"
  | "eq"
  | "neq"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "between"
  | "on"
  | "before"
  | "after"
  | "inLast"
  | "inNext"
  | "isAny"
  | "isNone"
  | "isTrue"
  | "isFalse"
  | "empty"
  | "notEmpty";

/** One filter: a column, an operator, and what was typed or picked. */
export interface FilterRule {
  id: string;
  column: string;
  op: FilterOp;
  /** Text, a number or an ISO day, as typed (a number of days for "in the last"). */
  value?: string;
  /** The other end of "between". */
  value2?: string;
  /** The choices for "is any of" and "is none of". */
  values?: string[];
}

/** Several filters, kept when all of them match or when any does. */
export interface FilterState {
  match: "all" | "any";
  rules: FilterRule[];
}

export const EMPTY_FILTERS: FilterState = { match: "all", rules: [] };

export const OPERATORS: Record<FieldKind, readonly { op: FilterOp; label: string }[]> = {
  text: [
    { op: "contains", label: "contains" },
    { op: "notContains", label: "doesn't contain" },
    { op: "is", label: "is" },
    { op: "isNot", label: "is not" },
    { op: "startsWith", label: "starts with" },
    { op: "empty", label: "is empty" },
    { op: "notEmpty", label: "is not empty" },
  ],
  number: [
    { op: "gte", label: "≥" },
    { op: "lte", label: "≤" },
    { op: "gt", label: ">" },
    { op: "lt", label: "<" },
    { op: "eq", label: "=" },
    { op: "neq", label: "≠" },
    { op: "between", label: "between" },
    { op: "empty", label: "is empty" },
    { op: "notEmpty", label: "is not empty" },
  ],
  date: [
    { op: "after", label: "after" },
    { op: "before", label: "before" },
    { op: "on", label: "on" },
    { op: "between", label: "between" },
    { op: "inLast", label: "in the last" },
    { op: "inNext", label: "in the next" },
    { op: "empty", label: "is empty" },
    { op: "notEmpty", label: "is not empty" },
  ],
  enum: [
    { op: "isAny", label: "is any of" },
    { op: "isNone", label: "is none of" },
    { op: "empty", label: "is empty" },
    { op: "notEmpty", label: "is not empty" },
  ],
  boolean: [
    { op: "isTrue", label: "is yes" },
    { op: "isFalse", label: "is no" },
  ],
};

export function operatorsFor(kind: FieldKind): readonly { op: FilterOp; label: string }[] {
  return OPERATORS[kind];
}

export function defaultOperator(kind: FieldKind): FilterOp {
  return OPERATORS[kind][0].op;
}

export function operatorLabel(kind: FieldKind, op: FilterOp): string {
  return OPERATORS[kind].find((o) => o.op === op)?.label ?? op;
}

/** Whether the operator reads a value at all ("is empty" and "is yes" don't). */
export function needsValue(op: FilterOp): boolean {
  return op !== "empty" && op !== "notEmpty" && op !== "isTrue" && op !== "isFalse";
}

/** A rule with the operator kept when the kind has it, else the kind's first. */
export function fitRule(rule: FilterRule, kind: FieldKind): FilterRule {
  return OPERATORS[kind].some((o) => o.op === rule.op) ? rule : { ...rule, op: defaultOperator(kind) };
}

/** Whether a rule says enough to filter by: one half-typed doesn't narrow anything (and doesn't count for "any"). */
export function ruleIsComplete(rule: FilterRule, kind: FieldKind): boolean {
  if (!OPERATORS[kind].some((o) => o.op === rule.op)) return false;
  if (!needsValue(rule.op)) return true;
  if (rule.op === "isAny" || rule.op === "isNone") return (rule.values?.length ?? 0) > 0;
  if (rule.op === "inLast" || rule.op === "inNext") {
    const n = parseNumber(rule.value);
    return n !== null && n >= 0;
  }
  if (kind === "number") return parseNumber(rule.value) !== null && (rule.op !== "between" || parseNumber(rule.value2) !== null);
  if (kind === "date") return toDay(rule.value) !== null && (rule.op !== "between" || toDay(rule.value2) !== null);
  return (rule.value ?? "").trim() !== "";
}

const truthy = (v: CellValue) => v === true || v === 1 || (typeof v === "string" && /^(true|yes|y|1)$/i.test(v.trim()));

/**
 * Whether a value passes a rule. `today` (an ISO day) is what "in the last" and "in the next" count from. Blank
 * values fail every comparison but pass "is empty" (and "is no", where a missing flag reads as no).
 */
export function matchRule(raw: CellValue, kind: FieldKind, rule: FilterRule, today: string): boolean {
  if (rule.op === "empty") return isBlank(raw);
  if (rule.op === "notEmpty") return !isBlank(raw);
  if (rule.op === "isTrue") return truthy(raw);
  if (rule.op === "isFalse") return !truthy(raw);
  switch (kind) {
    case "text": {
      const s = normalizeText(plainText(raw));
      const q = normalizeText(rule.value ?? "");
      if (rule.op === "contains") return s.includes(q);
      if (rule.op === "notContains") return !s.includes(q);
      if (rule.op === "startsWith") return s.startsWith(q);
      if (rule.op === "isNot") return s !== q;
      return s === q;
    }
    case "number": {
      const n = parseNumber(raw);
      const a = parseNumber(rule.value);
      if (a === null) return true;
      if (n === null) return false;
      switch (rule.op) {
        case "gte":
          return n >= a;
        case "lte":
          return n <= a;
        case "gt":
          return n > a;
        case "lt":
          return n < a;
        case "neq":
          return n !== a;
        case "between": {
          const b = parseNumber(rule.value2);
          if (b === null) return n >= a;
          return n >= Math.min(a, b) && n <= Math.max(a, b);
        }
        default:
          return n === a;
      }
    }
    case "date": {
      const d = toDay(raw);
      if (rule.op === "inLast" || rule.op === "inNext") {
        const days = parseNumber(rule.value);
        if (days === null) return true;
        if (d === null) return false;
        return rule.op === "inLast" ? d >= addDaysIso(today, -Math.round(days)) && d <= today : d >= today && d <= addDaysIso(today, Math.round(days));
      }
      const a = toDay(rule.value);
      if (a === null) return true;
      if (d === null) return false;
      if (rule.op === "before") return d < a;
      if (rule.op === "after") return d > a;
      if (rule.op === "between") {
        const b = toDay(rule.value2);
        if (b === null) return d >= a;
        return d >= (a < b ? a : b) && d <= (a < b ? b : a);
      }
      return d === a;
    }
    case "enum": {
      const want = (rule.values ?? []).map((v) => v.toLowerCase());
      if (!want.length) return true;
      const have = isBlank(raw) ? [] : (Array.isArray(raw) ? raw : [raw]).map((v) => plainText(v as CellValue).toLowerCase());
      const hit = have.some((v) => want.includes(v));
      return rule.op === "isNone" ? !hit : hit;
    }
    default:
      return truthy(raw);
  }
}

/** How a browser reads a column: its kind and its plain value for a row. */
export interface FieldReader<R> {
  kind: FieldKind;
  value: (row: R) => CellValue;
}

/** The rows the filters keep. Rules on columns that are gone, and rules not finished yet, are left out. */
export function applyFilters<R>(rows: readonly R[], filters: FilterState, field: (id: string) => FieldReader<R> | undefined, today: string): R[] {
  const live = filters.rules
    .map((rule) => ({ rule, f: field(rule.column) }))
    .filter((x): x is { rule: FilterRule; f: FieldReader<R> } => !!x.f && ruleIsComplete(x.rule, x.f.kind));
  if (!live.length) return [...rows];
  const test = (row: R, x: { rule: FilterRule; f: FieldReader<R> }) => matchRule(x.f.value(row), x.f.kind, x.rule, today);
  return rows.filter((row) => (filters.match === "any" ? live.some((x) => test(row, x)) : live.every((x) => test(row, x))));
}

/** How many of the rules are doing something now. */
export function liveRuleCount(filters: FilterState, kindOf: (id: string) => FieldKind | undefined): number {
  return filters.rules.filter((r) => {
    const k = kindOf(r.column);
    return k !== undefined && ruleIsComplete(r, k);
  }).length;
}

/** "Nov 27, 2026" for an ISO day. */
export function formatDay(iso: string): string {
  const d = isoToDate(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/** 1200 → "1,200"; 29.434 → "29.43". */
export function formatNumber(n: number, maxDigits = 2): string {
  return n.toLocaleString("en-US", { maximumFractionDigits: Number.isInteger(n) ? 0 : maxDigits });
}

/**
 * A rule in words, for its chip: "Plays ≥ 1,000", "Type is any of Original, EP", "Drop date in the last 30 days",
 * `Title contains "solo"`. `label` turns an enum value into its label.
 */
export function describeRule(rule: FilterRule, name: string, kind: FieldKind, label: (value: string) => string = (v) => v): string {
  const op = operatorLabel(kind, rule.op);
  if (!needsValue(rule.op)) return `${name} ${op}`;
  if (rule.op === "isAny" || rule.op === "isNone") return `${name} ${op} ${(rule.values ?? []).map(label).join(", ")}`;
  if (rule.op === "inLast" || rule.op === "inNext") {
    const n = parseNumber(rule.value) ?? 0;
    return `${name} ${op} ${formatNumber(n)} day${n === 1 ? "" : "s"}`;
  }
  const show = (v: string | undefined) => {
    if (kind === "number") {
      const n = parseNumber(v);
      return n === null ? (v ?? "") : formatNumber(n);
    }
    if (kind === "date") {
      const d = toDay(v);
      return d ? formatDay(d) : (v ?? "");
    }
    return `"${(v ?? "").trim()}"`;
  };
  if (rule.op === "between") return `${name} between ${show(rule.value)} and ${show(rule.value2)}`;
  return `${name} ${op} ${show(rule.value)}`;
}

/* ----------------------------------------------------------------- search */

/** A query's words; "quoted words" stay together. */
export function searchTerms(query: string): string[] {
  const out: string[] = [];
  for (const m of query.matchAll(/"([^"]*)"|(\S+)/g)) {
    const t = normalizeText(m[1] ?? m[2] ?? "");
    if (t) out.push(t);
  }
  return out;
}

/** The rows whose text has every word of the query somewhere in it (case and accents aside). */
export function searchRows<R>(rows: readonly R[], query: string, textOf: (row: R) => string): R[] {
  const terms = searchTerms(query);
  if (!terms.length) return [...rows];
  return rows.filter((row) => {
    const hay = normalizeText(textOf(row));
    return terms.every((t) => hay.includes(t));
  });
}

/* ---------------------------------------------------------------- sorting */

/**
 * A header click: on its own it sorts by that column alone (again to turn it round); with shift (`add`) the column
 * joins the sorts, turns round if it's in them, and leaves them on the click after that.
 */
export function toggleSort(sorts: readonly SortSpec[], id: string, firstDir: SortDir = "asc", add = false): SortSpec[] {
  const flip = (d: SortDir): SortDir => (d === "asc" ? "desc" : "asc");
  const at = sorts.findIndex((s) => s.id === id);
  if (!add) return [{ id, dir: at === 0 ? flip(sorts[0].dir) : firstDir }];
  if (at < 0) return [...sorts, { id, dir: firstDir }];
  if (sorts[at].dir === firstDir) return sorts.map((s, i) => (i === at ? { id, dir: flip(s.dir) } : s));
  return sorts.filter((_, i) => i !== at);
}

/* --------------------------------------------------------------- grouping */

/** Which group a row is in: its key, the words its header shows, and what groups sort by (the key if left out). */
export interface GroupOf {
  key: string;
  label?: string;
  order?: SortValue;
}

export interface RowGroup<R> {
  key: string;
  label: string;
  rows: R[];
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The group a value falls in by kind: a date by its month, yes or no, a list by its items joined, text as it is. */
export function groupOfValue(v: CellValue, kind: FieldKind, label: (value: string) => string = (s) => s): GroupOf {
  if (isBlank(v)) return { key: "" };
  if (kind === "date") {
    const d = toDay(v);
    if (!d) return { key: "" };
    const ym = d.slice(0, 7);
    return { key: ym, label: `${MONTHS[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}`, order: ym };
  }
  if (kind === "boolean") return truthy(v) ? { key: "yes", label: "Yes", order: 0 } : { key: "no", label: "No", order: 1 };
  const s = plainText(v);
  return { key: s.toLowerCase(), label: Array.isArray(v) ? v.map((x) => label(String(x))).join(", ") : label(s), order: label(s) };
}

/**
 * Rows in groups, each group keeping the rows' order. Groups go by their `order` (`dir` turns that round); the blank
 * group, rows with no value, goes last and is called `blankLabel`.
 */
export function groupRows<R>(rows: readonly R[], of: (row: R) => GroupOf | string | null | undefined, dir: SortDir = "asc", blankLabel = "None"): RowGroup<R>[] {
  const groups = new Map<string, RowGroup<R> & { order: SortValue }>();
  for (const row of rows) {
    const raw = of(row);
    const g: GroupOf = typeof raw === "string" ? { key: raw } : (raw ?? { key: "" });
    const key = g.key ?? "";
    let hit = groups.get(key);
    if (!hit) {
      hit = { key, label: key === "" ? blankLabel : (g.label ?? key), rows: [], order: key === "" ? null : (g.order ?? g.label ?? key) };
      groups.set(key, hit);
    }
    hit.rows.push(row);
  }
  const all = [...groups.values()];
  const named = sortRowsBy(
    all.filter((g) => g.key !== ""),
    [{ value: (g) => g.order, dir }],
  );
  const blank = all.filter((g) => g.key === "");
  return [...named, ...blank].map(({ key, label, rows: rs }) => ({ key, label, rows: rs }));
}

/* ----------------------------------------------------------------- totals */

export type TotalKind = "sum" | "avg" | "min" | "max" | "count";

export const TOTAL_LABELS: Record<TotalKind, string> = { sum: "Total", avg: "Average", min: "Lowest", max: "Highest", count: "With a value" };

/** What a column's values add up to. Blanks are left out; nothing to add up is null, never 0. */
export function aggregate(values: readonly CellValue[], kind: TotalKind): number | null {
  if (kind === "count") return values.filter((v) => !isBlank(v)).length;
  const ns = values.map((v) => (isBlank(v) ? null : parseNumber(v))).filter((n): n is number => n !== null);
  if (!ns.length) return null;
  switch (kind) {
    case "avg":
      return Math.round((ns.reduce((a, b) => a + b, 0) / ns.length) * 1e9) / 1e9;
    case "min":
      return Math.min(...ns);
    case "max":
      return Math.max(...ns);
    default:
      return Math.round(ns.reduce((a, b) => a + b, 0) * 1e9) / 1e9;
  }
}

/* ---------------------------------------------------------------- columns */

/** Which columns show, in what order, and how wide (px) the ones that were resized are. */
export interface ColumnLayout {
  order: string[];
  hidden: string[];
  widths: Record<string, number>;
}

/**
 * A layout for today's columns from a remembered one: ids that are gone are dropped, and a column added since goes
 * in after the column it follows by default (first, when none of those is there). `defaultHidden` columns start hidden.
 */
export function resolveLayout(ids: readonly string[], defaultHidden: readonly string[], saved?: Partial<ColumnLayout> | null): ColumnLayout {
  const known = new Set(ids);
  const order = (saved?.order ?? []).filter((id, i, a) => known.has(id) && a.indexOf(id) === i);
  const placed = new Set(order);
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    if (placed.has(id)) continue;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const p = order.indexOf(ids[j]);
      if (p >= 0) {
        at = p + 1;
        break;
      }
    }
    order.splice(at, 0, id);
    placed.add(id);
  }
  const savedOrder = new Set(saved?.order ?? []);
  const hidden = saved?.hidden
    ? [...saved.hidden.filter((id) => known.has(id)), ...defaultHidden.filter((id) => known.has(id) && !savedOrder.has(id) && !saved.hidden!.includes(id))]
    : defaultHidden.filter((id) => known.has(id));
  const widths: Record<string, number> = {};
  for (const [id, w] of Object.entries(saved?.widths ?? {})) if (known.has(id) && Number.isFinite(w) && w > 0) widths[id] = w;
  return { order, hidden: [...new Set(hidden)], widths };
}

/** The columns that show, in order. */
export function visibleIds(layout: ColumnLayout): string[] {
  const hidden = new Set(layout.hidden);
  return layout.order.filter((id) => !hidden.has(id));
}

/** An id taken out of a list and put back before or after another. Same array when nothing moves. */
export function moveId(order: readonly string[], id: string, target: string, place: "before" | "after"): string[] {
  if (id === target || !order.includes(id) || !order.includes(target)) return order as string[];
  const rest = order.filter((x) => x !== id);
  const at = rest.indexOf(target) + (place === "after" ? 1 : 0);
  rest.splice(at, 0, id);
  return rest.every((x, i) => x === order[i]) ? (order as string[]) : rest;
}

/** An id moved one place left (-1) or right (1) past the next one that isn't skipped (a hidden column). */
export function moveBy(order: readonly string[], id: string, delta: -1 | 1, skip: ReadonlySet<string> = new Set()): string[] {
  const i = order.indexOf(id);
  if (i < 0) return order as string[];
  for (let j = i + delta; j >= 0 && j < order.length; j += delta) {
    if (skip.has(order[j])) continue;
    return moveId(order, id, order[j], delta > 0 ? "after" : "before");
  }
  return order as string[];
}

export function clampWidth(w: number, min = 56, max = 900): number {
  return Math.round(Math.min(max, Math.max(min, w)));
}

/** Where a drop lands on something `size` long whose start is at `start`: the first half is before, the rest after. */
export function dropPlace(pointer: number, start: number, size: number): "before" | "after" {
  return pointer < start + size / 2 ? "before" : "after";
}

/* -------------------------------------------------------------- selection */

/** The keys from `from` to `to` (either way round), inclusive, in the list's order. */
export function rangeKeys(order: readonly string[], from: string, to: string): string[] {
  const a = order.indexOf(from);
  const b = order.indexOf(to);
  if (b < 0) return [];
  if (a < 0) return [to];
  return order.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** The selection with `keys` all ticked (`on`) or all unticked. */
export function setKeys(selected: ReadonlySet<string>, keys: readonly string[], on: boolean): Set<string> {
  const next = new Set(selected);
  for (const k of keys) {
    if (on) next.add(k);
    else next.delete(k);
  }
  return next;
}

/** Whether none, some or all of `keys` are selected (none when there are no keys). */
export function selectionState(keys: readonly string[], selected: ReadonlySet<string>): "none" | "some" | "all" {
  let n = 0;
  for (const k of keys) if (selected.has(k)) n++;
  return n === 0 ? "none" : n === keys.length ? "all" : "some";
}

/** Only the selected keys that are still there. Same set back when none went. */
export function pruneSelection(selected: ReadonlySet<string>, keys: readonly string[]): ReadonlySet<string> {
  const have = new Set(keys);
  let gone = false;
  for (const k of selected) if (!have.has(k)) gone = true;
  return gone ? new Set([...selected].filter((k) => have.has(k))) : selected;
}

/* --------------------------------------------------------------- keyboard */

/** Where a key moves the focus in a list of `count`: arrows one, Page keys `page`, Home and End to the ends. null: not a moving key. */
export function stepIndex(index: number, key: string, count: number, page = 10): number | null {
  if (count <= 0) return null;
  const last = count - 1;
  const at = index < 0 ? -1 : Math.min(index, last);
  switch (key) {
    case "ArrowDown":
      return Math.min(last, at + 1);
    case "ArrowUp":
      return at < 0 ? 0 : Math.max(0, at - 1);
    case "PageDown":
      return Math.min(last, Math.max(0, at) + page);
    case "PageUp":
      return Math.max(0, at - page);
    case "Home":
      return 0;
    case "End":
      return last;
    default:
      return null;
  }
}

/* ------------------------------------------------------------------ views */

/** Everything a view remembers: the search, the filters, the sorts, the grouping, the facet and the columns. */
export interface BrowserViewState {
  search: string;
  filters: FilterState;
  sort: SortSpec[];
  groupBy: string | null;
  facet: string | null;
  columns: ColumnLayout;
}

/** A view with a name: one the app ships, or one saved in the browser. */
export interface SavedView {
  id: string;
  name: string;
  state: Partial<BrowserViewState>;
}

/** What a browser can check a view against: its columns today, and which can group and which facets there are. */
export interface ViewContext {
  ids: readonly string[];
  defaultHidden: readonly string[];
  groupable: readonly string[];
  sortable: readonly string[];
  facets: readonly string[];
}

/**
 * A full, safe view from a partial one (remembered, saved or from the address): filters, sorts and grouping on
 * columns that are gone are dropped, a facet that's gone is cleared, and the columns are resolved for today's set.
 * `base` fills what the view leaves out.
 */
export function sanitizeView(view: Partial<BrowserViewState> | null | undefined, ctx: ViewContext, base?: Partial<BrowserViewState>): BrowserViewState {
  const v = { ...(base ?? {}), ...(view ?? {}) };
  const ids = new Set(ctx.ids);
  const filters: FilterState = {
    match: v.filters?.match === "any" ? "any" : "all",
    rules: (v.filters?.rules ?? [])
      .filter((r) => r && typeof r === "object" && ids.has(r.column) && typeof r.op === "string")
      .map((r, i) => ({ ...r, id: typeof r.id === "string" && r.id ? r.id : `r${i}` })),
  };
  const sortable = new Set(ctx.sortable);
  const seen = new Set<string>();
  const sort = (v.sort ?? []).filter((s) => {
    if (!s || !sortable.has(s.id) || seen.has(s.id)) return false;
    seen.add(s.id);
    return true;
  }).map((s) => ({ id: s.id, dir: s.dir === "desc" ? ("desc" as const) : ("asc" as const) }));
  const groupBy = v.groupBy && ctx.groupable.includes(v.groupBy) ? v.groupBy : null;
  const facet = v.facet && ctx.facets.includes(v.facet) ? v.facet : null;
  const columns = resolveLayout(ctx.ids, ctx.defaultHidden, v.columns ?? null);
  return { search: typeof v.search === "string" ? v.search : "", filters, sort, groupBy, facet, columns };
}

/** The parts of a view that matter, in a fixed shape, so two views can be compared as text. */
function viewKey(v: BrowserViewState): string {
  const widths = Object.keys(v.columns.widths)
    .sort()
    .map((k) => [k, v.columns.widths[k]]);
  return JSON.stringify([
    v.search.trim(),
    v.filters.match,
    v.filters.rules.map((r) => [r.column, r.op, r.value ?? "", r.value2 ?? "", [...(r.values ?? [])].sort()]),
    v.sort,
    v.groupBy,
    v.facet,
    v.columns.order,
    [...v.columns.hidden].sort(),
    widths,
  ]);
}

/** Whether two views show the same thing (rule ids aside). */
export function sameView(a: BrowserViewState, b: BrowserViewState): boolean {
  return viewKey(a) === viewKey(b);
}

/** What a browser keeps in storage. */
export interface StoredBrowser {
  current?: Partial<BrowserViewState>;
  viewId?: string | null;
  saved?: SavedView[];
}

/** Stored text read back, whatever state it's in (a missing key, old or broken JSON): never throws. */
export function readStored(text: string | null | undefined): StoredBrowser {
  if (!text) return {};
  try {
    const v = JSON.parse(text) as unknown;
    if (!v || typeof v !== "object") return {};
    const o = v as StoredBrowser;
    const saved = Array.isArray(o.saved) ? o.saved.filter((s) => s && typeof s.id === "string" && typeof s.name === "string" && s.state && typeof s.state === "object") : [];
    return {
      current: o.current && typeof o.current === "object" ? o.current : undefined,
      viewId: typeof o.viewId === "string" ? o.viewId : null,
      saved,
    };
  } catch {
    return {};
  }
}

/** A short id that's new each time. */
export function newId(prefix = "id"): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  const r = c?.randomUUID ? c.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${r}`;
}

/* ----------------------------------------------------------------- export */

/** Rows as tab-separated text that pastes into a spreadsheet: a cell with a tab, a line break or a quote is quoted. */
export function toTsv(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const cell = (s: string) => (/[\t\n\r"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return [header, ...rows].map((r) => r.map(cell).join("\t")).join("\n");
}
