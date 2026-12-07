import assert from "node:assert/strict";
import { test } from "node:test";
import {
  aggregate,
  applyFilters,
  defaultOperator,
  describeRule,
  distinctValues,
  fitRule,
  groupOfValue,
  groupRows,
  inferKind,
  isBlank,
  liveRuleCount,
  matchRule,
  moveBy,
  moveId,
  needsValue,
  parseNumber,
  pruneSelection,
  rangeKeys,
  readStored,
  resolveLayout,
  ruleIsComplete,
  sameView,
  sanitizeView,
  searchRows,
  searchTerms,
  selectionState,
  setKeys,
  stepIndex,
  toDay,
  toggleSort,
  toTsv,
  visibleIds,
  dropPlace,
  type FieldKind,
  type FilterRule,
  type ViewContext,
} from "./browser-logic.js";
import { sortRowsBy } from "./logic.js";

const TODAY = "2026-11-29";
const rule = (column: string, op: FilterRule["op"], extra: Partial<FilterRule> = {}): FilterRule => ({ id: `${column}-${op}`, column, op, ...extra });

test("values: blanks, numbers people type, days, and the kind most values look like", () => {
  for (const v of [null, undefined, "", Number.NaN, [], new Date("nope")]) assert.equal(isBlank(v as never), true, String(v));
  for (const v of [0, false, "x", ["a"]]) assert.equal(isBlank(v), false, String(v));
  assert.equal(parseNumber("1,200"), 1200);
  assert.equal(parseNumber("$29.43"), 29.43);
  assert.equal(parseNumber(" −7 "), -7);
  assert.equal(parseNumber("12abc"), null);
  assert.equal(parseNumber(""), null);
  assert.equal(toDay("2026-11-27"), "2026-11-27");
  assert.equal(toDay("2026-11-27T23:30:00Z"), "2026-11-27", "a date-time keeps its own day");
  assert.equal(toDay(new Date(2026, 10, 27, 12)), "2026-11-27");
  assert.equal(toDay("2026-02-31"), null, "a day that doesn't exist");
  assert.equal(toDay("not a day"), null);
  assert.equal(inferKind([null, 3]), "number");
  assert.equal(inferKind(["", "2026-11-27"]), "date");
  assert.equal(inferKind([true]), "boolean");
  assert.equal(inferKind([["a", "b"]]), "enum");
  assert.equal(inferKind(["Flip"]), "text");
  assert.equal(inferKind([]), "text");
  assert.deepEqual(distinctValues(["flip", "Original", "FLIP", null, ["ep", "flip"], "item 10", "item 2"]), ["ep", "flip", "item 2", "item 10", "Original"]);
});

test("text filters: contains, is, starts with, case and accents aside", () => {
  const m = (v: string, r: FilterRule) => matchRule(v, "text", r, TODAY);
  assert.equal(m("Making Money Solo", rule("t", "contains", { value: "money" })), true);
  assert.equal(m("Café Remix", rule("t", "contains", { value: "cafe" })), true, "accents aside");
  assert.equal(m("Making Money Solo", rule("t", "notContains", { value: "money" })), false);
  assert.equal(m("Tipsy", rule("t", "is", { value: " tipsy " })), true);
  assert.equal(m("Tipsy", rule("t", "isNot", { value: "tipsy" })), false);
  assert.equal(m("Madeline [NHI Flip]", rule("t", "startsWith", { value: "made" })), true);
  assert.equal(matchRule(null, "text", rule("t", "empty"), TODAY), true);
  assert.equal(matchRule("x", "text", rule("t", "notEmpty"), TODAY), true);
});

test("number filters: comparisons, between either way round, and blanks fail a comparison", () => {
  const m = (v: unknown, r: FilterRule) => matchRule(v as never, "number", r, TODAY);
  assert.equal(m(1900, rule("n", "gte", { value: "1,000" })), true);
  assert.equal(m(900, rule("n", "gte", { value: "1000" })), false);
  assert.equal(m(5, rule("n", "lt", { value: "5" })), false);
  assert.equal(m(5, rule("n", "lte", { value: "5" })), true);
  assert.equal(m(5, rule("n", "eq", { value: "5.0" })), true);
  assert.equal(m(5, rule("n", "neq", { value: "5" })), false);
  assert.equal(m(50, rule("n", "between", { value: "100", value2: "10" })), true);
  assert.equal(m(150, rule("n", "between", { value: "10", value2: "100" })), false);
  assert.equal(m(null, rule("n", "gte", { value: "0" })), false);
  assert.equal(m(null, rule("n", "empty")), true);
  assert.equal(m("29.43", rule("n", "gt", { value: "29" })), true, "a number held as text");
});

test("date filters: on, before, after, between, and the last or next N days from today", () => {
  const m = (v: unknown, r: FilterRule) => matchRule(v as never, "date", r, TODAY);
  assert.equal(m("2026-11-27", rule("d", "on", { value: "2026-11-27" })), true);
  assert.equal(m("2026-11-27", rule("d", "before", { value: "2026-11-27" })), false);
  assert.equal(m("2026-11-27", rule("d", "after", { value: "2026-11-20" })), true);
  assert.equal(m("2026-11-27", rule("d", "between", { value: "2026-12-31", value2: "2026-11-01" })), true);
  assert.equal(m("2026-11-01", rule("d", "inLast", { value: "30" })), true);
  assert.equal(m("2026-10-29", rule("d", "inLast", { value: "30" })), false);
  assert.equal(m("2026-12-04", rule("d", "inNext", { value: "7" })), true);
  assert.equal(m("2026-12-07", rule("d", "inNext", { value: "7" })), false);
  assert.equal(m("2026-11-28", rule("d", "inNext", { value: "7" })), false, "yesterday isn't next");
  assert.equal(m(null, rule("d", "after", { value: "2026-01-01" })), false);
  assert.equal(m(new Date(2026, 10, 27, 9), rule("d", "on", { value: "2026-11-27" })), true);
});

test("enum filters read a list too; yes/no reads a missing flag as no", () => {
  const m = (v: unknown, r: FilterRule, kind: FieldKind = "enum") => matchRule(v as never, kind, r, TODAY);
  assert.equal(m("flip", rule("e", "isAny", { values: ["Flip", "ep"] })), true);
  assert.equal(m("original", rule("e", "isAny", { values: ["flip"] })), false);
  assert.equal(m("original", rule("e", "isNone", { values: ["flip"] })), true);
  assert.equal(m(["house", "tech"], rule("e", "isAny", { values: ["tech"] })), true);
  assert.equal(m(["house", "tech"], rule("e", "isNone", { values: ["tech"] })), false);
  assert.equal(m(null, rule("e", "isNone", { values: ["tech"] })), true);
  assert.equal(m(true, rule("b", "isTrue"), "boolean"), true);
  assert.equal(m(null, rule("b", "isFalse"), "boolean"), true);
  assert.equal(m("yes", rule("b", "isTrue"), "boolean"), true);
});

test("rules: what needs a value, what counts as finished, and a rule refitted to a new column's kind", () => {
  assert.equal(needsValue("empty"), false);
  assert.equal(needsValue("isTrue"), false);
  assert.equal(needsValue("contains"), true);
  assert.equal(ruleIsComplete(rule("t", "contains", { value: " " }), "text"), false);
  assert.equal(ruleIsComplete(rule("n", "between", { value: "1" }), "number"), false);
  assert.equal(ruleIsComplete(rule("n", "between", { value: "1", value2: "2" }), "number"), true);
  assert.equal(ruleIsComplete(rule("d", "after", { value: "soon" }), "date"), false);
  assert.equal(ruleIsComplete(rule("d", "inLast", { value: "-3" }), "date"), false);
  assert.equal(ruleIsComplete(rule("e", "isAny", { values: [] }), "enum"), false);
  assert.equal(ruleIsComplete(rule("t", "gte", { value: "3" }), "text"), false, "an operator the kind doesn't have");
  assert.equal(fitRule(rule("x", "gte", { value: "3" }), "text").op, "contains");
  assert.equal(fitRule(rule("x", "empty"), "date").op, "empty", "a shared operator is kept");
  assert.equal(defaultOperator("enum"), "isAny");
});

test("applyFilters: all or any, ignoring unfinished rules and columns that are gone", () => {
  const rows = [
    { t: "Madeline", n: 1900, type: "flip" },
    { t: "Tipsy", n: null, type: "flip" },
    { t: "Making Money Solo", n: 40, type: "original" },
  ];
  const field = (id: string) =>
    ({ t: { kind: "text" as const, value: (r: (typeof rows)[0]) => r.t }, n: { kind: "number" as const, value: (r: (typeof rows)[0]) => r.n }, type: { kind: "enum" as const, value: (r: (typeof rows)[0]) => r.type } })[id as "t" | "n" | "type"];
  const names = (rs: typeof rows) => rs.map((r) => r.t);
  assert.deepEqual(names(applyFilters(rows, { match: "all", rules: [rule("type", "isAny", { values: ["flip"] }), rule("n", "gte", { value: "100" })] }, field, TODAY)), ["Madeline"]);
  assert.deepEqual(names(applyFilters(rows, { match: "any", rules: [rule("t", "contains", { value: "tip" }), rule("n", "lt", { value: "100" })] }, field, TODAY)), ["Tipsy", "Making Money Solo"]);
  assert.deepEqual(names(applyFilters(rows, { match: "any", rules: [rule("t", "contains", { value: "" }), rule("n", "lt", { value: "100" })] }, field, TODAY)), ["Making Money Solo"], "a half-typed rule doesn't make 'any' match everything");
  assert.deepEqual(names(applyFilters(rows, { match: "all", rules: [rule("gone", "contains", { value: "x" })] }, field, TODAY)), ["Madeline", "Tipsy", "Making Money Solo"]);
  assert.equal(liveRuleCount({ match: "all", rules: [rule("t", "contains", { value: "a" }), rule("n", "gte"), rule("gone", "empty")] }, (id) => field(id)?.kind), 1);
});

test("describeRule says a filter in words for its chip", () => {
  assert.equal(describeRule(rule("n", "gte", { value: "1000" }), "Plays", "number"), "Plays ≥ 1,000");
  assert.equal(describeRule(rule("e", "isAny", { values: ["original", "ep"] }), "Type", "enum", (v) => ({ original: "Original", ep: "EP" })[v] ?? v), "Type is any of Original, EP");
  assert.equal(describeRule(rule("d", "inLast", { value: "30" }), "Drop date", "date"), "Drop date in the last 30 days");
  assert.equal(describeRule(rule("d", "between", { value: "2026-11-01", value2: "2026-11-30" }), "Drop date", "date"), "Drop date between Nov 1, 2026 and Nov 30, 2026");
  assert.equal(describeRule(rule("t", "contains", { value: " solo " }), "Title", "text"), 'Title contains "solo"');
  assert.equal(describeRule(rule("n", "empty"), "Downloads", "number"), "Downloads is empty");
  assert.equal(describeRule(rule("b", "isTrue"), "Next drop", "boolean"), "Next drop is yes");
});

test("quick search: every word somewhere in the row, quoted words together", () => {
  assert.deepEqual(searchTerms(' Money  "nhi flip" Café '), ["money", "nhi flip", "cafe"]);
  const rows = ["Madeline [NHI Flip] flip", "Making Money Solo original", "Tipsy [NHI Flip] flip"];
  assert.deepEqual(searchRows(rows, "flip tip", (r) => r), ["Tipsy [NHI Flip] flip"]);
  assert.deepEqual(searchRows(rows, '"nhi flip"', (r) => r), [rows[0], rows[2]]);
  assert.deepEqual(searchRows(rows, "   ", (r) => r), rows);
});

test("sorts: several at once, blanks last either way, ties kept; a header click and a shift-click", () => {
  const rows = [
    { t: "b", n: 2 },
    { t: "a", n: 2 },
    { t: "c", n: null },
    { t: "d", n: 1 },
  ];
  const by = (dirN: "asc" | "desc", dirT: "asc" | "desc") =>
    sortRowsBy(rows, [
      { value: (r) => r.n, dir: dirN },
      { value: (r) => r.t, dir: dirT },
    ]).map((r) => r.t);
  assert.deepEqual(by("asc", "asc"), ["d", "a", "b", "c"]);
  assert.deepEqual(by("desc", "desc"), ["b", "a", "d", "c"], "the blank stays last turned round too");
  assert.deepEqual(sortRowsBy(rows, []).map((r) => r.t), ["b", "a", "c", "d"]);
  assert.deepEqual(toggleSort([], "plays", "desc"), [{ id: "plays", dir: "desc" }]);
  assert.deepEqual(toggleSort([{ id: "plays", dir: "desc" }], "plays", "desc"), [{ id: "plays", dir: "asc" }]);
  assert.deepEqual(toggleSort([{ id: "plays", dir: "desc" }, { id: "date", dir: "asc" }], "date"), [{ id: "date", dir: "asc" }], "a plain click on a second sort makes it the only one");
  const one = [{ id: "type", dir: "asc" as const }];
  const two = toggleSort(one, "plays", "desc", true);
  assert.deepEqual(two, [{ id: "type", dir: "asc" }, { id: "plays", dir: "desc" }]);
  const flipped = toggleSort(two, "plays", "desc", true);
  assert.deepEqual(flipped[1], { id: "plays", dir: "asc" });
  assert.deepEqual(toggleSort(flipped, "plays", "desc", true), one, "the third shift-click takes it off");
});

test("groups: rows keep their order, groups go by their order, the blank group last", () => {
  const rows = [
    { t: "a", type: "original", d: "2026-11-27" },
    { t: "b", type: "flip", d: "2026-10-02" },
    { t: "c", type: null, d: null },
    { t: "d", type: "flip", d: "2026-11-06" },
  ];
  const g = groupRows(rows, (r) => groupOfValue(r.type, "enum", (v) => v[0].toUpperCase() + v.slice(1)), "asc", "No type");
  assert.deepEqual(
    g.map((x) => [x.key, x.label, x.rows.map((r) => r.t)]),
    [
      ["flip", "Flip", ["b", "d"]],
      ["original", "Original", ["a"]],
      ["", "No type", ["c"]],
    ],
  );
  assert.deepEqual(groupRows(rows, (r) => groupOfValue(r.type, "enum"), "desc").map((x) => x.key), ["original", "flip", ""]);
  const months = groupRows(rows, (r) => groupOfValue(r.d, "date"));
  assert.deepEqual(
    months.map((x) => [x.key, x.label]),
    [
      ["2026-10", "October 2026"],
      ["2026-11", "November 2026"],
      ["", "None"],
    ],
  );
  assert.deepEqual(groupOfValue(true, "boolean"), { key: "yes", label: "Yes", order: 0 });
  assert.deepEqual(groupRows(["x", "y"], (r) => r).map((x) => x.key), ["x", "y"], "a plain string is the key");
});

test("aggregate: totals leave blanks out, and nothing to add up is null, never 0", () => {
  assert.equal(aggregate([1900, null, "31", Number.NaN], "sum"), 1931);
  assert.equal(aggregate([20, 9.43], "sum"), 29.43);
  assert.equal(aggregate([2, 4, null], "avg"), 3);
  assert.equal(aggregate([2, 4], "min"), 2);
  assert.equal(aggregate([2, 4], "max"), 4);
  assert.equal(aggregate([2, null, "", 0], "count"), 2);
  assert.equal(aggregate([null, undefined], "sum"), null);
  assert.equal(aggregate([], "avg"), null);
});

test("columns: a remembered layout meets today's columns", () => {
  const ids = ["date", "title", "type", "plays", "spend"];
  const fresh = resolveLayout(ids, ["spend"]);
  assert.deepEqual(fresh, { order: ids, hidden: ["spend"], widths: {} });
  // Remembered before "plays" existed, with "type" moved first and "spend" shown.
  const old = resolveLayout(ids, ["spend"], { order: ["type", "date", "title", "gone", "spend"], hidden: [], widths: { title: 320, gone: 90, type: -1 } });
  assert.deepEqual(old.order, ["type", "plays", "date", "title", "spend"], "a new column goes in after the column it follows by default (type)");
  assert.deepEqual(old.hidden, [], "spend was shown on purpose");
  assert.deepEqual(old.widths, { title: 320 });
  const added = resolveLayout(["a", "b", "new"], ["new"], { order: ["b", "a"], hidden: [] });
  assert.deepEqual(added.order, ["b", "new", "a"], "after b, the column it follows by default");
  assert.deepEqual(added.hidden, ["new"], "a column added since, hidden by default, starts hidden");
  assert.deepEqual(visibleIds({ order: ["a", "b", "c"], hidden: ["b"], widths: {} }), ["a", "c"]);
});

test("moving columns and rows: by a drop, by one place past hidden ones", () => {
  const order = ["a", "b", "c", "d"];
  assert.deepEqual(moveId(order, "a", "c", "after"), ["b", "c", "a", "d"]);
  assert.deepEqual(moveId(order, "d", "a", "before"), ["d", "a", "b", "c"]);
  assert.equal(moveId(order, "b", "c", "before"), order, "already there: the same array");
  assert.equal(moveId(order, "a", "zz", "before"), order);
  assert.deepEqual(moveBy(order, "a", 1, new Set(["b"])), ["b", "c", "a", "d"], "past the hidden one");
  assert.deepEqual(moveBy(order, "c", -1), ["a", "c", "b", "d"]);
  assert.equal(moveBy(order, "a", -1), order);
  assert.equal(dropPlace(10, 0, 40), "before");
  assert.equal(dropPlace(25, 0, 40), "after");
});

test("selection: a shift-click run, ticking a set, and what the header tick shows", () => {
  const keys = ["1", "2", "3", "4", "5"];
  assert.deepEqual(rangeKeys(keys, "4", "2"), ["2", "3", "4"]);
  assert.deepEqual(rangeKeys(keys, "gone", "2"), ["2"]);
  assert.deepEqual([...setKeys(new Set(["1"]), ["2", "3"], true)], ["1", "2", "3"]);
  assert.deepEqual([...setKeys(new Set(["1", "2"]), ["2"], false)], ["1"]);
  assert.equal(selectionState(keys, new Set()), "none");
  assert.equal(selectionState(keys, new Set(["1"])), "some");
  assert.equal(selectionState(keys, new Set(keys)), "all");
  assert.equal(selectionState([], new Set()), "none");
  const sel = new Set(["1", "9"]);
  assert.deepEqual([...pruneSelection(sel, keys)], ["1"]);
  const kept = new Set(["1"]);
  assert.equal(pruneSelection(kept, keys), kept, "nothing gone: the same set");
});

test("stepIndex: where the arrow, page and end keys go", () => {
  assert.equal(stepIndex(-1, "ArrowDown", 5), 0);
  assert.equal(stepIndex(0, "ArrowUp", 5), 0);
  assert.equal(stepIndex(2, "ArrowDown", 5), 3);
  assert.equal(stepIndex(4, "ArrowDown", 5), 4);
  assert.equal(stepIndex(1, "PageDown", 30), 11);
  assert.equal(stepIndex(3, "PageUp", 30), 0);
  assert.equal(stepIndex(3, "Home", 30), 0);
  assert.equal(stepIndex(3, "End", 30), 29);
  assert.equal(stepIndex(3, "x", 30), null);
  assert.equal(stepIndex(0, "ArrowDown", 0), null);
});

test("views: sanitized against today's columns, compared, and read back from storage whatever state it's in", () => {
  const ctx: ViewContext = { ids: ["date", "title", "type", "plays"], defaultHidden: ["plays"], groupable: ["date", "type"], sortable: ["date", "title", "plays"], facets: ["out", "ahead"] };
  const v = sanitizeView(
    {
      search: "flip",
      filters: { match: "any", rules: [rule("type", "isAny", { values: ["flip"] }), rule("gone", "contains", { value: "x" }), { column: "plays", op: "gte", value: "1" } as FilterRule] },
      sort: [
        { id: "plays", dir: "desc" },
        { id: "type", dir: "asc" },
        { id: "plays", dir: "asc" },
      ],
      groupBy: "plays",
      facet: "sideways",
    },
    ctx,
  );
  assert.equal(v.search, "flip");
  assert.equal(v.filters.match, "any");
  assert.deepEqual(v.filters.rules.map((r) => r.column), ["type", "plays"]);
  assert.ok(v.filters.rules.every((r) => r.id), "every rule gets an id");
  assert.deepEqual(v.sort, [{ id: "plays", dir: "desc" }], "type can't sort here, and plays only once");
  assert.equal(v.groupBy, null, "plays can't group");
  assert.equal(v.facet, null);
  assert.deepEqual(v.columns.hidden, ["plays"]);
  const base = sanitizeView({ facet: "out" }, ctx);
  assert.equal(sanitizeView({}, ctx, { facet: "out" }).facet, "out", "the base fills what the view leaves out");
  assert.equal(sameView(base, sanitizeView({ facet: "out", filters: { match: "all", rules: [] } }, ctx)), true);
  assert.equal(sameView(base, sanitizeView({ facet: "ahead" }, ctx)), false);
  const a = sanitizeView({ filters: { match: "all", rules: [{ id: "x1", column: "type", op: "isAny", values: ["b", "a"] }] } }, ctx);
  const b = sanitizeView({ filters: { match: "all", rules: [{ id: "y2", column: "type", op: "isAny", values: ["a", "b"] }] } }, ctx);
  assert.equal(sameView(a, b), true, "rule ids and the order of picked values aside");
  assert.deepEqual(readStored(null), {});
  assert.deepEqual(readStored("{broken"), {});
  assert.deepEqual(readStored('"text"'), {});
  const back = readStored(JSON.stringify({ current: { facet: "out" }, viewId: "out", saved: [{ id: "v1", name: "Mine", state: {} }, { id: 3 }, null] }));
  assert.deepEqual(back, { current: { facet: "out" }, viewId: "out", saved: [{ id: "v1", name: "Mine", state: {} }] });
});

test("toTsv pastes into a spreadsheet: a cell with a tab, a line break or a quote is quoted", () => {
  assert.equal(toTsv(["Title", "Plays"], [["Madeline", "1900"], ['Say "no"\tnow', ""]]), 'Title\tPlays\nMadeline\t1900\n"Say ""no""\tnow"\t');
});
