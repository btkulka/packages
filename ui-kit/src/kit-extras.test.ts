import assert from "node:assert/strict";
import { test } from "node:test";
import { matchCombo, parseCombo } from "./app-hooks.js";
import { heatmapLayout, weekStartOf } from "./charts/heatmap.js";
import { niceTop, spread, tint } from "./charts/util.js";
import { buildIconsModule, iconBody, setsUsed, type IconifySet } from "./icons-gen.js";

const key = (k: string, mods: Partial<Record<"ctrlKey" | "metaKey" | "altKey" | "shiftKey", boolean>> = {}) => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });

test("combos: mod is Ctrl or ⌘, unnamed modifiers must be up, Shift may type a symbol", () => {
  const k = parseCombo("mod+k");
  assert.equal(matchCombo(k, key("k", { ctrlKey: true })), true);
  assert.equal(matchCombo(k, key("K", { metaKey: true })), true);
  assert.equal(matchCombo(k, key("k")), false);
  assert.equal(matchCombo(parseCombo("g"), key("g", { ctrlKey: true })), false);
  assert.equal(matchCombo(parseCombo("?"), key("?", { shiftKey: true })), true);
  assert.equal(matchCombo(parseCombo("shift+n"), key("n")), false);
  assert.equal(matchCombo(parseCombo("space"), key(" ")), true);
  assert.equal(matchCombo(parseCombo("ArrowLeft"), key("ArrowLeft")), true);
  assert.equal(matchCombo(parseCombo("esc"), key("Escape")), true);
  assert.equal(matchCombo(parseCombo("ctrl+plus"), key("+", { ctrlKey: true })), true);
  assert.equal(matchCombo(parseCombo("ctrl++"), key("+", { ctrlKey: true })), true);
  assert.equal(matchCombo(parseCombo("ctrl+s"), key("s", { metaKey: true })), false, "ctrl means Ctrl only");
});

test("charts: a round top, an even spread of labels, tints of any colour", () => {
  assert.equal(niceTop(0), 1);
  assert.equal(niceTop(7), 10);
  assert.equal(niceTop(180), 200);
  assert.equal(niceTop(2400), 2500);
  assert.equal(niceTop(500), 500);
  assert.deepEqual(spread(10, 3), [0, 5, 9]);
  assert.deepEqual(spread(1, 6), [0]);
  assert.equal(tint("var(--ui-accent)", 0.18), "color-mix(in srgb, var(--ui-accent) 18%, transparent)");
});

test("heatmap: weeks as columns from the week's first day, months where their first week falls", () => {
  assert.equal(weekStartOf("2026-12-17", 0), "2026-12-13");
  assert.equal(weekStartOf("2026-12-17", 1), "2026-12-14");
  const cells = Array.from({ length: 40 }, (_, i) => {
    const d = new Date(2026, 10, 20 + i, 12);
    return { date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` };
  });
  const { columns, months } = heatmapLayout(cells, 1);
  assert.equal(columns[0][0], null, "the Monday before 20 Nov is outside");
  assert.equal(columns[0][4]?.date, "2026-11-20");
  assert.ok(columns.every((c) => c.length === 7));
  assert.deepEqual(months.map((m) => m.month), [11]);
  assert.equal(columns.flat().filter(Boolean).length, 40);
  assert.deepEqual(heatmapLayout([], 0), { columns: [], months: [] });
});

const lucide: IconifySet = {
  prefix: "lucide",
  width: 24,
  height: 24,
  icons: {
    plus: { body: '<path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 12h14m-7-7v14"/>' },
    big: { body: "<path/>", width: 32 },
  },
  aliases: { add: { parent: "plus" } },
};
const tabler: IconifySet = { width: 24, height: 24, icons: { x: { body: '<g fill="none" stroke="currentColor"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M18 6 6 18"/></g>' } } };

test("icons: bodies lose their own stroke settings, groups and blank backgrounds; aliases resolve; sizes are checked", () => {
  assert.equal(iconBody("plus", { lucide }), '<path d="M5 12h14m-7-7v14"/>');
  assert.equal(iconBody("lucide:add", { lucide }), '<path d="M5 12h14m-7-7v14"/>');
  assert.equal(iconBody("tabler:x", { tabler }), '<path d="M18 6 6 18"/>');
  assert.equal(iconBody("custom:dot", {}, { custom: { dot: ' <circle r="2"/> ' } }), '<circle r="2"/>');
  assert.throws(() => iconBody("lucide:big", { lucide }), /32×24px, not 24/);
  assert.throws(() => iconBody("lucide:nope", { lucide }), /no icon "nope"/);
  assert.throws(() => iconBody("ph:x", { lucide }), /npm|install/i);
});

test("icons: the module has the lists as IconDefs and the maps typed by their keys", () => {
  const config = {
    lists: { FOOD_ICONS: [["plus", "lucide:plus", "Plus", "Things", ["add"]] as const, { name: "x", icon: "tabler:x", label: "X", group: "Things" }] },
    maps: { UI_ICONS: { add: "plus", close: "tabler:x" }, NAV_ICONS: ["plus"] },
  };
  assert.deepEqual(setsUsed(config), ["lucide", "tabler"]);
  const { text, counts } = buildIconsModule(config, { lucide, tabler });
  assert.deepEqual(counts, { FOOD_ICONS: 2, UI_ICONS: 2, NAV_ICONS: 1 });
  assert.match(text, /^\/\/ Made by ui-kit-icons from Lucide \(ISC\), Tabler Icons \(MIT\)\./);
  assert.match(text, /import type \{ IconDef \} from "@btkulka\/ui-kit";/);
  assert.match(text, /export const FOOD_ICONS: IconDef\[\] = \[\n  \{"name":"plus","label":"Plus","group":"Things","keywords":\["add"\],"body":/);
  assert.match(text, /export type UiIconName = keyof typeof UI_ICONS;/);
  assert.match(text, /"plus": "<path/);
  assert.throws(() => buildIconsModule({ lists: { A: [["a", "plus", "A", "G"], ["a", "plus", "A", "G"]] } }, { lucide }), /Two icons named "a"/);
  const plain = buildIconsModule({ maps: { UI_ICONS: ["plus"] }, typedMaps: false }, { lucide }).text;
  assert.match(plain, /export const UI_ICONS: Record<string, string> = \{/);
  assert.doesNotMatch(plain, /import type/);
});
