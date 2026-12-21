# @btkulka/ui-kit

The controls Ben's web apps share, in React, themed by CSS variables. Built for Gourmet Guru and meant for any app of Ben's that wants the same feel. It looks like Benhäus out of the box; each app gives it its own design system.

**The feel:** things settle and never bounce: a press sinks to 97% in 120ms, thumbs and sheets glide over 240–280ms on one easing (`cubic-bezier(0.2, 0.8, 0.2, 1)`), leaving uses a quicker ease-in. Swipes and sheet drags follow the finger 1:1 and then settle. Under reduced motion nothing moves; there are only fades. Everything tappable is 44px or more. Inputs are 16px so iOS never zooms, hover styles apply only where a pointer can hover (iOS keeps `:hover` on after a tap), and long press is a pointer timer, because Safari never fires `contextmenu` on touch.

## Use

```json
"dependencies": { "@btkulka/ui-kit": "file:../packages/ui-kit" }
```

```ts
import "@btkulka/ui-kit/styles.css"; // before the app's own CSS
import { Button, Sheet, Segmented, ToastProvider } from "@btkulka/ui-kit";
```

React is a peer. An app on Vite linking this folder needs one copy of React: `resolve: { dedupe: ["react", "react-dom"] }` (Gourmet Guru adds it in `vite.config.ts`, and as a tiny plugin in its dev server). The kit's types are React 19's, so the app should be on React 19 too.

In dev, Vite serves only files it resolved itself from outside the app's folder, and the stylesheet's `url()`s (the `midnight` and `daylight` fonts) aren't among them: allow the packages folder, `server: { fs: { allow: [appRoot, "../packages"] } }` (album-choice-ranker passes it from its app-server plugin). `vite build` needs nothing.

## Themes

Every piece reads `--ui-*` variables. The stylesheet ships four stock themes, each a `[data-ui-theme="<id>"]` block that sets every token, named for how they look rather than whose they are:

| Theme | Look |
| --- | --- |
| `midnight` (default) | Benhäus's night look: black ground, quiet surfaces, gold for the primary action and focus, navy for what's selected (the tab bar's pill), Inter and Inter Tight (shipped in `dist/fonts/`). Plain `:root` gets it too, so an app that sets nothing looks like Benhäus. |
| `daylight` | Benhäus's day look: the same gold and navy on light grey and white. |
| `graphite` | Graphite with a blue accent: the kit's first look, before themes. |
| `ember` | A warm room after dark (Gourmet Guru's Hearth): walnut, terracotta, candle amber, sage, berry; Figtree and Newsreader when the app loads them. |

Pick one with `<html data-ui-theme="graphite">` in `index.html`, or in code:

```ts
import { setUiTheme, UI_THEMES } from "@btkulka/ui-kit";
setUiTheme("daylight");                                 // data-ui-theme on <html>
setUiTheme("ember", document.querySelector("#preview")!); // or on one part of the page
```

`UI_THEMES` lists them (id, label, light or dark, a line about it), `getUiTheme()` reads the current one, `DEFAULT_UI_THEME` is `"midnight"`, `UI_TOKENS` lists every token.

### Customizing a theme for an app

Any app can make a stock theme its own. Set tokens in the app's stylesheet, after the kit's:

```css
/* src/theme.css: graphite, in this app's violet */
:root {
  --ui-accent: #8b5cf6;
  --ui-accent-hi: #a78bfa;
  --ui-accent-ink: #ffffff;
  --ui-accent-text: #ddd6fe;
  --ui-focus: #a78bfa;
}
```

- Put them on `:root` to change whatever theme is chosen, or on `[data-ui-theme="graphite"]` to change only that one (an app offering day and night can tune each).
- The `-soft` and `-line` tints are mixed from their base colour (`color-mix`), so `--ui-accent` alone re-tints soft fills and outlines. Set `-hi`, `-ink` (text on a filled control) and `-text` too when the new colour needs them; `-ink` especially, when the new accent is light where the old was dark or the other way round.
- Anything can be changed: surfaces, ink, fonts, radii, shadows, the tab bar. Gourmet Guru maps its whole Hearth palette this way.
- For what changes while the app runs (a user's colour, a settings screen), `customizeUiTheme({ "--ui-accent": "#8b5cf6" })` sets the tokens on `<html>` (or a given element) over the theme, and `null` takes one off again.

The tokens: `--ui-bg`, `--ui-surface`(`-2`, `-3`), `--ui-field`, `--ui-line`(`-2`), `--ui-ink`(`-2`, `-3`), `--ui-label`, `--ui-placeholder`, `--ui-accent` (`-hi`, `-ink`, `-soft`, `-line`, `-text`), the same but `-hi` for `good`, `warn` and `danger`, `--ui-font`, `--ui-display` (and `-weight`, `-tracking`), the radii `--ui-r-sheet`/`-card`/`-field`, `--ui-highlight`, `--ui-shadow`(`-lift`), `--ui-focus`, `--ui-backdrop`, `--ui-sheet-bg`, `--ui-toast-bg`, `--ui-toast-error`, `--ui-tabbar-bg`/`-pill`/`-ink`, `--ui-compact-bg`, and `color-scheme`. `--ui-toast-bottom` and the easings are mechanics, the same under every theme; an app may still move the toasts.

## Adding it to an app

Installing the kit means giving the app a design system of its own. Until it has one, it looks like Benhäus, which is fine for a first run and wrong for a finished app.

1. Add the dependency, `import "@btkulka/ui-kit/styles.css"` before the app's own CSS, and dedupe React (above).
2. **Create the app's design system.** Claude does this as part of installing the kit, without being asked. Make it on Claude Design: a Design System artifact built from the app's look as it stands, or from the Benhäus design system for a new app (tokens, type, the controls as cards). Then bring it into the app: pick the stock theme nearest to it and customize that in the app's own stylesheet (above), with `data-ui-theme` on `<html>`. The customization lives in the app.
3. Record both in the app's CLAUDE.md: the design system's link, the base theme, and that a token or control changed in one is changed in the other.
4. Use the kit's controls in place of the app's own buttons, switches, fields, segmented choices, banners and confirm steps.

The app's own classes (Tailwind, CSS modules) can read the same tokens (`var(--ui-accent)`), so the app and the kit never drift apart.

## What's in it

| Piece | What it does |
|---|---|
| `Button` | primary, secondary, quiet, good, danger; sm/md/lg; an icon; `busy` keeps its width and swaps the icon for a spinner |
| `IconButton` | round, icon only, still named (`label`) |
| `ConfirmButton` | destructive without a dialog: the first tap arms it ("Delete?", filled, a bar draining 3s), the second does it; leaving or Escape disarms. With no words of its own it's just its icon until armed |
| `Check` | the round checkbox: the tick draws itself, a little pop, a 44px target around 30px; `onHold` gives it a second action for a long hold (a ring fills, a buzz when it fires; Shift+Enter from the keyboard) |
| `Switch`, `SwitchRow` | a switch whose thumb squishes while pressed; a whole row that flips one |
| `Segmented` | choices (or tabs) with a thumb that slides; arrow keys; scrolls sideways and keeps the pick in view |
| `TileGroup` | big drawn choices in a grid, one lit |
| `Chip`, `RemovableChip` | filter, toggle (tick slides in) or quick add (`pop="+1"` floats up from the tap) |
| `TagInput` | tags as chips: Enter, comma or Tab adds; paste "a, b, c" adds three; Backspace lights the last, then removes it; suggestions with arrow keys |
| `StarRating` | stars 1-5: tapped, whole or with `step={0.5}` half stars (the left half of a star is its half; a slider to the keyboard; the same value again clears it; a mouse previews), or read-only with a part-filled star for an average; `--ui-stars` colours them (default warn) |
| `Stepper` | a number without the number keyboard: − and + (hold to repeat, faster), arrow keys, typing "1 1/2" or "½" |
| `TextField`, `SearchField`, `TextArea`, `Select`, `Field` | icon, clear button, `onCommit` (blur or Enter, only when changed); Escape empties a search; a text area that grows; a native select dressed to match (phones keep their wheel) |
| `TokenField` | a field for lists ("2 avocados, spin") that finishes the word after the last comma from your suggestions; a tap keeps the keyboard up |
| `DateStrip` | a day in one tap: the next two weeks as chips, a calendar chip for later, past or far days shown as their own chip; `past` turns it around for a day something happened (the last two weeks up to today, the calendar chip first, no later day) |
| `Sheet` | bottom sheet on phones, centred panel on wide screens; follows a drag down from its handle or title (past 120px or a flick closes it); sinks out however it closes; focus stays inside; Escape closes the top one only; keyboard-aware (fits the space above the phone's keyboard and keeps the focused field in view); Enter on a field marked `enterKeyHint="next"` moves on; an optional `hero` picture; `initialFocus` only on desktop by default, so phones keep their keyboard down |
| `Menu`, `useContextMenu`, `useLongPress`, `MenuButton` | one menu for long press (a finger, 450ms), right-click and the menu key or Shift+F10: an action sheet on touch, a popover with a mouse; arrow keys, first-letter jumps, ticks, headings, separators, danger tones |
| `SwipeRow` | swipe right for one action, left for another; buzzes when it would commit, flies off or springs back; leaves vertical scrolling alone; takes a `menu` too; `endFar` gives a left swipe a second step past a snag (the row holds still a moment, then breaks through), with `confirm` holding it open on a button first |
| `AnimatedList` | rows unfold in, fold their height away when they go, and glide to new places on a re-sort; leaving rows can't be tapped; a big swap (a filter) just swaps |
| `ToastProvider`, `useToasts` | toasts that rise in and fold away, an action (Undo) with a draining timer that pauses on touch, hover or focus; swipe one aside to dismiss |
| `TabBar` | a floating bar on phones, a rail from 900px, with a pill that glides to the current section; hides while a phone's keyboard is up; `phoneTabs={4}` keeps a phone's bar to the first four and a More tab whose sheet holds the rest (the rail keeps them all) |
| `PageHeader` | a screen's big title, and a slim sticky bar that slides down with the title and key actions once it scrolls away; tap the bar to go back to the top |
| `DataTable` | a table to look through and sort: sticky header and first column, rows that open and have a menu, the arrow keys; given more, several sorts, fixed widths that resize, columns that drag, groups that fold, ticks, a totals footer and rows that move by a grip |
| `DataBrowser` | a whole data browser over a `DataTable`: search, a typed filter builder, facet chips, multi-sort, columns shown, hidden, resized and dragged, grouping with totals, saved views, selection with Copy, and rows that open and move (below) |
| `Disclosure` | opens by height, folds away |
| `Spinner`, `ProgressBar`, `Skeleton`, `Banner`, `Tag`, `EmptyState`, `Avatar`, `Row` | the small things, all toned (neutral, accent, good, warn, danger). `ProgressBar` takes `value` 0–1, or none for a band that sweeps while how far isn't known, with a `label` and a `detail` above it |
| `SvgIcon`, `IconBadge`, `IconPicker` | icons as data (`IconDef`: SVG for a 24px box), a tinted badge, and a searchable, grouped picker sheet with "automatic" first |
| `useKeyboardAware`, `useHotkey`, `useRepeat`, `useLatest`, `useResize`, `cx`, `mergeRefs` | the plumbing: `ui-keyboard-open` on the body while a phone's keyboard is up; page shortcuts ("/" to search) that stay quiet while typing or under a sheet; press-and-hold |
| `motion`, `fold`, `unfold`, `haptic`, `reducedMotion`, `EASE` | Web Animations that respect reduced motion; a light vibration where the device has one |
| `parseAmount`, `stepValue`, `splitTags`, `addTags`, `swipeOutcome`, `swipeFar`, `mergePresence`, `currentToken`, `completeToken`, `rankSuggestions`, ISO day helpers, `initials`, `hueFor` | the decisions as plain functions, tested on their own (`src/logic.test.ts`) |
| `applyFilters`, `matchRule`, `describeRule`, `searchRows`, `sortRowsBy`, `toggleSort`, `groupRows`, `aggregate`, `resolveLayout`, `moveId`, `rangeKeys`, `stepIndex`, `sanitizeView`, `sameView`, `toTsv` and the rest of `src/browser-logic.ts` | the DataBrowser's decisions, the same way (`src/browser-logic.test.ts`) |
| `Card`, `Tip`, `Confirm` | a surface with a head (title, a line under it, actions); a styled tooltip (450ms on hover, at once when another just closed, on keyboard focus, never for a tap's focus); asking before something that can't be undone, in a Sheet (a promise keeps the button busy) |
| `ErrorBoundary` | a render crash gets a recovery card (Try again, Reload, and with `onClearData` "Clear saved data and reload") instead of a blank page; `fallback`, `onError`, `resetKeys`, `fullScreen` |
| the app hooks (below) | `useAsync`/`useLoad`, the revision (`bumpRevision`, `useRevisionPoll`, `useStaleOnReturn`), `useAction`, `useNotify`, `usePersisted`/`useLocalPref`, `useMedia`, `useKeyboardShortcuts`, `useEscapeKey` |
| `@btkulka/ui-kit/charts` (below) | `Sparkline`, `BarChart`, `LineChart`, `Heatmap`, `HeatStrip`, `Ring`, `Meter`, `StatTile`, `RankedBars` |
| `ui-kit-icons` (below) | the bin that builds an app's `src/icons.gen.ts` from Lucide, Tabler and drawings of its own |

## App hooks

The hooks every app on app-server copied, from the root or `@btkulka/ui-kit/hooks`:

- **The revision.** One number for the page; `bumpRevision()` makes every `useAsync` load again. `useRevisionPoll(() => api.rev())` (once, in the App) asks the server every 4s while the page is in view, and at once when it comes back or gets focus, and bumps when its number moves, so two phones and a desktop stay current. `useStaleOnReturn(60_000)` bumps when the page comes back after a minute away. `useRevision()` reads it.
- **`useAsync(fn, deps, { revision })`** (also `useLoad`): `{ data, error, loading, reload, set, setData }`. Loads on mount, when deps change and when the revision moves; keeps the last data while it loads again; drops an answer a newer load overtook. `error` is the message or null.
- **`useAction(options)`**: `{ run, busy, notify }`. `run(fn, "Logged")` is busy while it runs, toasts its error (resolving undefined), and when it worked bumps the revision (`refresh: false` to not) and toasts the message, with Undo when there is one: the run's own (`run(fn, { ok, undo: (result) => () => api.restore(result.items) })`) or what `takeUndo` gives (app-server/client's `takeChange` and an undo route: `takeUndo: () => { const c = api.takeChange(); return c && (async () => (await api.undo(c.batch)).label.replace(/^Undo: /, "Undone: ")) }`). An Undo bumps the revision after it, and text it resolves to is shown.
- **`useNotify()`**: `{ show(text, undo?), fail(e) }` on the kit's toasts, for code outside `useAction`.
- **`usePersisted(key, initial, { parse, serialize, merge, storage, sync })`** (also `useLocalPref`): a per-device value in localStorage as JSON, `[value, set]`. A stored object is spread over the initial one (a key added later gets its default); `parse` checks what was stored; `serialize` returning null removes the key (an empty list); failures are silent.
- **`useMedia(query)`**: a media query, following it.
- **`useKeyboardShortcuts(map, options)`**: a page's shortcuts in one object, `{ "/": focusSearch, "mod+k": palette, "arrowleft, a": prev, "1": () => go("curate"), space: toggle }`. Ignored while typing (shadow DOM included), with `ignore: "interactive"` on any button, link, menu or dialog too; under a sheet unless `inSheets`; on a held key unless `allowRepeat`. A handler returning false leaves the key alone; a handled key's default is prevented (and with `capture`, it runs before the page's own handlers and stops them). `parseCombo` and `matchCombo` are the matching on its own.
- **`useEscapeKey(handler, enabled)`**: Escape from anywhere, fields included.

## Charts (`@btkulka/ui-kit/charts`)

Plain SVG, themed by the kit's variables: grid `--ui-line`, axis `--ui-line-2`, labels `--ui-ink-3`, the series `--ui-accent` unless given a `color` (any CSS colour or variable; lighter steps are `color-mix` tints of it). Tooltips follow hover, focus and tap; their styles are in `styles.css`.

| Chart | What it takes |
|---|---|
| `Sparkline` | `points` (numbers, or `{ value, label }`), `width`/`height` or `fluid` (stretch to the container), `color`, `lastColor`, `area`, `min`/`max`, `onHover(point)` (a crosshair) |
| `BarChart` | `bars` (`{ label, value \| null, segments?, detail?, soft?, name? }`; segments stack), `color`, `max` or `niceScale`, `yTicks` (`true`: 0, half, top), `formatValue`, `labelEvery`, `labelFrom` ("end" keeps the latest labelled), `labelPeak`, `labelLast`, `table` (an "As a table" twin), `tooltip`, `onPick`, `label` |
| `LineChart` | `points` (`{ x, y }`), `yMin`/`yMax` (below zero for a balance) or `fit`, `formatY`, `formatX`, `yTicks`, `xTicks`, `endLabel`, `area`, `label` |
| `Heatmap` | a calendar: `cells` (`{ date, ratio \| null, label, miss?, skipped?, tint? }`), `weekStart` (0 Sunday … 6), `onPick(date)`, `legend`, `formatDay`, `cell` size. One Tab stop; arrows walk days and weeks. `heatmapLayout` and `weekStartOf` are its layout on its own |
| `HeatStrip` | a row of cells: `values`, `target`, `labels`, `size` |
| `Ring` | `fraction`, `color`, `size`, `stroke`, `over` (drawn in danger), something in the middle |
| `Meter` | a thin progress bar: `fraction`, `color`, `height`, `over` |
| `StatTile` | `label`, `value`, `unit`, `sub`, `delta` (a signed `{ value, text, against, upIsGood }` coloured good or bad, or words with `deltaDir`), `eyebrow`, `caption`, `spark` (hovering it shows that point in place of the delta), `hero` |
| `RankedBars` | `rows` (`{ name, value, sub?, color? }`), `format`, `max`, a title with each row's share, `onPick` |

How the apps' own charts map onto them: habit-tracker's `BarChart`, `LineChart`, `Heatmap` and `Ring` take the same props (its `rgba(color)` tints become `color-mix`); Gourmet Guru's SpendChart is a `BarChart` with `niceScale`, `yTicks`, `formatValue={money}`, `table` and `detail` for trips, its WasteChart one with two `segments`, its Tile a `StatTile` with `sub`; Lift Planner's Sparkline and HeatStrip take `points`/`values` as they are; orange-friction's StatTile is `StatTile` with `eyebrow`, `caption`, `delta` and `spark`.

## Icons: `ui-kit-icons`

Builds an app's `src/icons.gen.ts` with only the icons it lists, as plain SVG markup, from the Iconify sets the app installs (`npm i -D @iconify-json/lucide`, and `@iconify-json/tabler` or others if it uses them; they are looked up from the app's folder). Add `"icons:gen": "ui-kit-icons"` to the app's scripts and an `icons.config.mjs` beside its package.json:

```js
export default {
  out: "src/icons.gen.ts",                 // the default
  custom: { tomato: '<path d="…"/>' },     // drawings of the app's own, on the same 24px grid ("custom:tomato")
  lists: {                                 // IconDef[] exports, for SvgIcon and IconPicker
    FOOD_ICONS: [["carrot", "lucide:carrot", "Carrot", "Vegetables", ["carrot", "parsnip"]], ["bread", "tabler:bread", "Bread", "Bakery", ["loaf"]]],
  },
  maps: { UI_ICONS: { undo: "lucide:undo-2", settings: "settings-2" } }, // name → SVG; no prefix means Lucide
};
```

Each icon loses its own stroke settings (the page's apply), wrapping groups and Tabler's blank background; aliases resolve; an icon that isn't 24px, a missing one and two of one name in a list are errors. Maps are typed by their keys (`as const`, and `UiIconName` for `UI_ICONS`); `typedMaps: false` gives `Record<string, string>`. `ui-kit-icons --check` fails when the file on disk is out of date; `ui-kit-icons --map UI_ICONS plus x search` makes one map of Lucide icons with no config. The decisions are `src/icons-gen.ts` (`iconBody`, `buildIconsModule`), tested.

## DataBrowser

A data browser for a set of rows, after Delphi's: the app hands it every row and says what each column holds, and it does the rest.

- **Quick search** across the text and enum columns: every word somewhere in the row, case and accents aside, "quoted words" together; `/` puts the cursor in it.
- **A filter builder**: column, operator, value, typed by what the column holds (text: contains, is, starts with, empty; number: ≥ ≤ > < = ≠ between; date: after, before, on, between, in the last or next N days; enum: is any of, is none of, as chips; yes/no). Several combine, all or any; a half-typed filter narrows nothing. Closed, the live filters stay as removable chips.
- **Facet chips** (`facets`): "All" and one chip per facet, each with how many of the filtered rows it holds.
- **Sorting by the headers**: a click sorts, again turns it round; shift-click adds a second sort (numbered), turns it, then takes it off. Blanks go last either way.
- **Columns**: shown and hidden, resized by a header's edge (double-click puts it back), and dragged by the header to a new place (or Move left/right in the header's menu, or the Columns panel, which drags too and has ↑/↓ for keyboards).
- **Grouping** by any column but a number (a date by its month; `group` for your own bands): group headers fold, say how many rows they hold, and show each column's total for the group. A totals footer stays at the bottom for every row shown.
- **Saved views**: the search, filters, sorts, grouping and columns together. `presetViews` are the app's (they can't be deleted); the rest are saved in the browser. The view button says which is open and marks it once it's changed, with Update, Undo changes and Reset. Everything is remembered under `storageKey` (or the app keeps saved views with `savedViews`/`onSavedViewsChange`).
- **Rows**: open on a click (not on a link or button inside), a tap or Enter; the arrow keys, Page keys, Home and End walk them; with `selectable`, ticks, shift-click runs, Space, Shift+arrows and Ctrl+A select, and a bar offers Copy (tab-separated, pastes into a sheet) and `selectionActions`. `rowMenu` gives each row a kit menu; `rowProps` puts an app's own attributes on its `<tr>` (an id, a class, `data-*` its own scripts read).
- **Moving rows** (`onMoveRow`): a grip (drag, touch included) or Alt+↑/↓ moves a row onto another, while the rows are in the app's own order (no sort, no grouping). `canMoveRow` and `canDropRow` say which; the callback gets the row, its target, before or after, and every row in the new order.

```tsx
import { DataBrowser, type BrowserColumn } from "@btkulka/ui-kit";

const columns: BrowserColumn<Release>[] = [
  { id: "title", label: "Title", kind: "text", sticky: true, hideable: false, width: 260, value: (r) => r.title, render: (r) => <a href={r.href}>{r.title}</a> },
  { id: "type", label: "Type", kind: "enum", options: [{ value: "flip", label: "Flip" }, { value: "original", label: "Original" }], value: (r) => r.type, render: (r) => r.typeLabel },
  { id: "date", label: "Date", kind: "date", value: (r) => r.dropDate, render: (r) => r.dateLabel },
  { id: "plays", label: "Plays", kind: "number", align: "end", firstDir: "desc", total: "sum", value: (r) => r.plays, render: (r) => r.plays ?? "—" },
];

<DataBrowser
  rows={releases}
  columns={columns}
  rowKey={(r) => r.id}
  label="Releases"
  noun={{ one: "release", other: "releases" }}
  storageKey="my-app.releases"
  facets={[{ id: "out", label: "Out", match: (r) => r.released }]}
  presetViews={[{ id: "top", name: "Most played", state: { facet: "out", sort: [{ id: "plays", dir: "desc" }] } }]}
  defaultView="top"
  onRowOpen={(r) => (location.href = r.href)}
  selectable
  onMoveRow={({ rows }) => saveOrder(rows)}
/>
```

What a column says, beyond a DataTable column's: `kind` (read off the values when left out), `value` (the plain value filters, sorts, groups and totals read; `sort` when left out), `text` (what search and Copy find), `options` (an enum's choices and labels), `total` (`"sum"`, `"avg"`, `"min"`, `"max"`, `"count"` or your own), `formatTotal`, `group`, `hidden`, `hideable`, `sortable`, `filterable`, `searchable`, `groupable`, `width` (px). `openView` and `initialView` lay a view over what was remembered once, on mount (a link that asks for a view or a sort); `apiRef` lets the app open or apply a view from outside (a tile above the table); `today` is what "in the last N days" counts from.

It composes `DataTable`, which grew the parts: several sorts (`sorts`, `onSortsChange`), `presorted` rows, `groups` that fold, fixed `widths` with `onResize`, `onMoveColumn`, a selection (`selected`, `onSelectedChange`), `onMoveRow`, a sticky `footer`, `headerMenu`, `rowProps`, `pageSize` and the arrow keys. Used on its own with none of them, it's the table it was. The decisions are plain functions in `src/browser-logic.ts` (filters, search, sorts, groups, totals, column layouts, selection, keys, views), tested in `src/browser-logic.test.ts`. Its controls take a desktop table's size with a mouse and keep 44px by touch; its look is the theme's tokens, so an app's theme customization dresses it too (nhi-dash's Tracks is the worked example).

## Working on it

`npm run build` (dual ESM and CommonJS, plus `dist/styles.css` and `dist/fonts/`), `npm test` (the logic tests, the DataBrowser's, and the theme checks: every theme listed and in the stylesheet, every theme setting every token). Inter and Inter Tight are under the SIL Open Font License, copied from the Benhäus design system. Apps load `dist/`, so build after a change. The look is drawn on the Gourmet Guru canvas's Controls board in Claude Design.
