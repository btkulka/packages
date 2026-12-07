import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type MutableRefObject, type ReactNode, type RefObject } from "react";
import {
  aggregate,
  applyFilters,
  defaultOperator,
  describeRule,
  distinctValues,
  EMPTY_FILTERS,
  fitRule,
  formatNumber,
  groupOfValue,
  groupRows,
  inferKind,
  liveRuleCount,
  moveBy,
  moveId,
  needsValue,
  newId,
  operatorsFor,
  plainText,
  pruneSelection,
  readStored,
  ruleIsComplete,
  sameView,
  sanitizeView,
  searchRows,
  dropPlace,
  toTsv,
  TOTAL_LABELS,
  visibleIds,
  type BrowserViewState,
  type CellValue,
  type FieldKind,
  type FilterOp,
  type FilterRule,
  type FilterState,
  type GroupOf,
  type SavedView,
  type SortSpec,
  type TotalKind,
  type ViewContext,
} from "./browser-logic.js";
import { Button, IconButton } from "./button.js";
import { Chip, RemovableChip } from "./chips.js";
import { SearchField, Select, TextField } from "./fields.js";
import { cx, useHotkey } from "./hooks.js";
import { dateToIso, sortRowsBy, type SortValue } from "./logic.js";
import type { MenuEntry, MenuSpec } from "./menu.js";
import { DataTable, Ghost, usePointerDrag, type DataColumn, type DataGroup, type RowAttributes, type RowMove } from "./table.js";

/** A DataBrowser column: a DataTable column that also says what it holds, so it can be searched, filtered, grouped and totalled. */
export interface BrowserColumn<R> extends DataColumn<R> {
  /** What it holds: decides its filter's operators and how it groups. Left out, it's read off the values. */
  kind?: FieldKind;
  /** Its plain value (no React): what filters, sorting, grouping and totals read. Left out: `sort`. */
  value?: (row: R) => CellValue;
  /** The words quick search and Copy find in it. Left out: the value as text (an enum's label). */
  text?: (row: R) => string;
  /** An enum's choices, with their labels. Left out: every value the rows have. */
  options?: { value: string; label: string }[];
  /** Sortable by a header click (default: when it has a value). */
  sortable?: boolean;
  /** Offered in the filter builder (default: when it has a value). */
  filterable?: boolean;
  /** Read by quick search (default: text and enum columns). */
  searchable?: boolean;
  /** Offered under Group (default: anything with a value but a number). */
  groupable?: boolean;
  /** Which group a row is in, when that isn't its value (a date's year, a number's band). */
  group?: (row: R) => GroupOf | string | null | undefined;
  /** What the footer and each group header show under it: a sum, an average, the least, the most, a count, or your own. */
  total?: TotalKind | ((rows: readonly R[]) => ReactNode);
  /** How a total is written (default 1,234.5). */
  formatTotal?: (n: number) => ReactNode;
  /** Hidden until someone shows it. */
  hidden?: boolean;
  /** Can be hidden (default true; false for the row's name). */
  hideable?: boolean;
}

/** A chip above the table that narrows the rows ("Out", "Ahead"); one at a time, "All" first. */
export interface BrowserFacet<R> {
  id: string;
  label: string;
  match: (row: R) => boolean;
  /** Shown when the pointer rests on it. */
  title?: string;
}

/** What an app can do to a browser from outside (a tile that opens a view, a link on the page). */
export interface DataBrowserApi {
  /** Lays a partial view over the current one; `viewId` marks which named view that is (null: none). */
  apply: (view: Partial<BrowserViewState>, viewId?: string | null) => void;
  /** Opens a preset or saved view by id. */
  open: (viewId: string) => void;
  reset: () => void;
  readonly state: BrowserViewState;
}

export interface DataBrowserProps<R> {
  rows: readonly R[];
  columns: BrowserColumn<R>[];
  rowKey: (row: R) => string | number;
  /** Names the table for screen readers. */
  label: string;
  /** What a row is called, for the count and the footer: { one: "track", other: "tracks" }. */
  noun?: { one: string; other: string };
  /** Remembers the current view and the saved views in localStorage under this key. */
  storageKey?: string;
  /** What a fresh browser opens on, and Reset goes back to: a view, or the id of a preset. */
  defaultView?: Partial<BrowserViewState> | string;
  /** Opens this preset or saved view on mount, over whatever was remembered (a link that asks for one). */
  openView?: string;
  /** Laid over the view on mount, after `openView` (a sort the address asked for). */
  initialView?: Partial<BrowserViewState>;
  /** Ready-made views from the app; they can't be deleted. */
  presetViews?: SavedView[];
  /** The saved views, when the app keeps them (with `onSavedViewsChange`); otherwise `storageKey` does. */
  savedViews?: SavedView[];
  onSavedViewsChange?: (views: SavedView[]) => void;
  /** Every change to the view. */
  onViewChange?: (view: BrowserViewState) => void;
  /** Chips that narrow the rows, one at a time, with how many each has. */
  facets?: BrowserFacet<R>[];
  allLabel?: string;
  /** A row opens: a click on it (not on a link or button in it), a tap, or Enter. */
  onRowOpen?: (row: R) => void;
  /** A row's menu: long press, right-click or the menu key. */
  rowMenu?: (row: R) => MenuSpec | null;
  /** Extra attributes for a row's <tr> (an id, a class, data-* a page's own scripts read). */
  rowProps?: (row: R) => RowAttributes | undefined;
  /** Ticks on the rows, a bar for what's ticked (with Copy), and `selectionActions` in it. */
  selectable?: boolean;
  selectionActions?: (rows: R[], clear: () => void) => ReactNode;
  /**
   * Rows move by a grip (drag, touch included, or Alt+↑/↓) onto another row. Offered while the rows are in the
   * app's own order: no sort and no grouping. `rows` is the order with the move made, across every row passed in.
   */
  onMoveRow?: (move: RowMove<R> & { rows: R[] }) => void;
  canMoveRow?: (row: R) => boolean;
  canDropRow?: (row: R, target: R) => boolean;
  /** The app's own buttons, at the end of the toolbar. */
  actions?: ReactNode;
  /** Shown when there are no rows at all. */
  empty?: ReactNode;
  searchPlaceholder?: string;
  /** A key that puts the cursor in the search ("/" by default; false for none). */
  searchHotkey?: string | false;
  /** How many rows to draw before "Show more" (default 300). */
  pageSize?: number;
  /** The ISO day "in the last N days" counts from (default: today here). */
  today?: string;
  /** For the app to drive it from outside. */
  apiRef?: MutableRefObject<DataBrowserApi | null>;
  className?: string;
}

interface Meta<R> {
  col: BrowserColumn<R>;
  id: string;
  name: string;
  kind: FieldKind;
  value: (row: R) => CellValue;
  text: (row: R) => string;
  options: { value: string; label: string }[];
  label: (v: string) => string;
  sort?: (row: R) => SortValue;
  filterable: boolean;
  searchable: boolean;
  groupable: boolean;
  hideable: boolean;
  group: (row: R) => GroupOf | string | null | undefined;
}

const WIDTH: Record<FieldKind, number> = { text: 200, number: 120, date: 136, enum: 130, boolean: 100 };

const SORT_WORDS: Record<FieldKind, [string, string]> = {
  text: ["A to Z", "Z to A"],
  enum: ["A to Z", "Z to A"],
  number: ["Smallest first", "Largest first"],
  date: ["Oldest first", "Newest first"],
  boolean: ["No first", "Yes first"],
};

const sortValueOf = (v: CellValue): SortValue => {
  if (v instanceof Date) return v.getTime();
  if (Array.isArray(v)) return v.join(", ");
  return v as SortValue;
};

/** Leading, trailing and doubled separators out. */
function tidy(items: (MenuEntry | false | null | undefined)[]): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const it of items) {
    if (!it) continue;
    if ("separator" in it && (!out.length || "separator" in out[out.length - 1])) continue;
    out.push(it);
  }
  while (out.length && "separator" in out[out.length - 1]) out.pop();
  return out;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * A data browser for a set of rows: quick search, a filter builder (column, operator, value, typed by what the
 * column holds; several combined, all or any), facet chips, sorting by the headers (shift-click for a second sort),
 * columns shown, hidden, resized and dragged into a new order, grouping by a column with groups that fold and say
 * how many rows and what they add up to, a totals footer, saved views (search, filters, sorts, columns and grouping
 * together), row selection with Copy, the arrow keys, and rows that open. It composes DataTable; the app hands it
 * every row and says what each column holds.
 */
export function DataBrowser<R>(props: DataBrowserProps<R>) {
  const { rows, columns, rowKey, label, noun = { one: "row", other: "rows" }, storageKey, presetViews = [], facets = [], allLabel = "All", onRowOpen, rowMenu, rowProps, selectable, selectionActions, onMoveRow, canMoveRow, canDropRow, actions, empty, searchPlaceholder = "Search", searchHotkey = "/", pageSize = 300, apiRef, className } = props;
  const today = props.today ?? dateToIso(new Date());
  const nounOf = (n: number) => (n === 1 ? noun.one : noun.other);

  /* ---- what each column holds */
  const sample = rows.length > 200 ? rows.slice(0, 200) : rows;
  const metas: Meta<R>[] = useMemo(
    () =>
      columns.map((col) => {
        const value = col.value ?? (col.sort ? (r: R) => col.sort!(r) as CellValue : () => null);
        const has = col.value !== undefined || col.sort !== undefined;
        const kind = col.kind ?? inferKind(sample.map(value));
        const options = col.options ?? (kind === "enum" ? distinctValues(rows.map(value)).map((v) => ({ value: v, label: v })) : []);
        const byValue = new Map(options.map((o) => [o.value.toLowerCase(), o.label]));
        const labelOf = (v: string) => byValue.get(v.toLowerCase()) ?? v;
        const text =
          col.text ??
          ((r: R) => {
            const v = value(r);
            if (kind === "enum") return (Array.isArray(v) ? v : [v]).map((x) => labelOf(plainText(x as CellValue))).join(", ");
            return plainText(v);
          });
        const name = col.name ?? (typeof col.label === "string" ? col.label : (col.ariaLabel ?? col.id));
        return {
          col,
          id: col.id,
          name,
          kind,
          value,
          text,
          options,
          label: labelOf,
          sort: col.sort ?? (has && col.sortable !== false ? (r: R) => sortValueOf(value(r)) : undefined),
          filterable: col.filterable ?? has,
          searchable: col.searchable ?? (has && (kind === "text" || kind === "enum")),
          groupable: col.groupable ?? (col.group !== undefined || (has && kind !== "number")),
          hideable: col.hideable ?? true,
          group: col.group ?? ((r: R) => groupOfValue(value(r), kind, labelOf)),
        };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [columns, rows],
  );
  const metaById = useMemo(() => new Map(metas.map((m) => [m.id, m])), [metas]);

  /* ---- the view: remembered, opened, or laid over */
  const ctxKey = `${metas.map((m) => `${m.id}${m.groupable ? "g" : ""}${m.sort ? "s" : ""}${m.col.hidden ? "h" : ""}`).join(",")}|${facets.map((f) => f.id).join(",")}`;
  const ctx: ViewContext = useMemo(
    () => ({
      ids: metas.map((m) => m.id),
      defaultHidden: metas.filter((m) => m.col.hidden).map((m) => m.id),
      groupable: metas.filter((m) => m.groupable).map((m) => m.id),
      sortable: metas.filter((m) => m.sort).map((m) => m.id),
      facets: facets.map((f) => f.id),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ctxKey],
  );
  const store = storage();
  const remembered = useMemo(() => (storageKey && store ? readStored(store.getItem(storageKey)) : {}), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [savedOwn, setSavedOwn] = useState<SavedView[]>(() => remembered.saved ?? []);
  const saved = props.savedViews ?? savedOwn;
  const allViews = useMemo(() => [...presetViews, ...saved], [presetViews, saved]);
  const findView = (id: string | null | undefined) => (id ? allViews.find((v) => v.id === id) : undefined);
  const defaultPreset = typeof props.defaultView === "string" ? presetViews.find((v) => v.id === props.defaultView) : undefined;
  const defaultPartial: Partial<BrowserViewState> = typeof props.defaultView === "string" ? (defaultPreset?.state ?? {}) : (props.defaultView ?? {});
  const defaultState = useMemo(() => sanitizeView(defaultPartial, ctx), [ctx, JSON.stringify(defaultPartial)]); // eslint-disable-line react-hooks/exhaustive-deps
  const viewState = (v: SavedView) => sanitizeView(v.state, ctx, defaultPartial);

  const [state, setState] = useState<BrowserViewState>(() => {
    let s = remembered.current ? sanitizeView(remembered.current, ctx, defaultPartial) : defaultState;
    const opened = findView(props.openView);
    if (opened) s = viewState(opened);
    if (props.initialView) s = sanitizeView({ ...s, ...props.initialView }, ctx);
    return s;
  });
  const [viewId, setViewId] = useState<string | null>(() => {
    if (findView(props.openView)) return props.openView!;
    if (remembered.current) return remembered.viewId ?? null;
    return defaultPreset?.id ?? null;
  });
  const view = useMemo(() => sanitizeView(state, ctx), [state, ctx]);
  const applied = findView(viewId);
  const appliedState = applied ? viewState(applied) : defaultState;
  const modified = !sameView(view, appliedState);

  const update = (fn: (s: BrowserViewState) => BrowserViewState) => setState((s) => fn(sanitizeView(s, ctx)));
  const patch = (p: Partial<BrowserViewState>) => update((s) => ({ ...s, ...p }));

  // Remember it (a little after the last change, so a column drag isn't a hundred writes).
  useEffect(() => {
    if (!storageKey || !store) return;
    const t = setTimeout(() => {
      try {
        store.setItem(storageKey, JSON.stringify({ current: view, viewId, saved: props.savedViews ? undefined : savedOwn }));
      } catch {
        /* a full or private store: the view just isn't remembered */
      }
    }, 250);
    return () => clearTimeout(t);
  }, [view, viewId, savedOwn, storageKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const onViewChange = useRef(props.onViewChange);
  onViewChange.current = props.onViewChange;
  const firstView = useRef(true);
  useEffect(() => {
    if (firstView.current) {
      firstView.current = false;
      return;
    }
    onViewChange.current?.(view);
  }, [view]);

  const setSaved = (next: SavedView[]) => {
    if (props.savedViews === undefined) setSavedOwn(next);
    props.onSavedViewsChange?.(next);
  };
  const openView = (id: string) => {
    const v = findView(id);
    if (!v) return;
    setState(viewState(v));
    setViewId(v.id);
  };
  const resetView = () => {
    setState(defaultState);
    setViewId(defaultPreset?.id ?? null);
  };
  const api: DataBrowserApi = {
    apply: (p, id) => {
      patch(p);
      if (id !== undefined) setViewId(id);
    },
    open: openView,
    reset: resetView,
    state: view,
  };
  if (apiRef) apiRef.current = api;

  /* ---- the rows: search, filters, facet, sort, groups */
  const deferred = useDeferredValue(view);
  const haystack = useMemo(() => {
    const searchable = metas.filter((m) => m.searchable);
    const m = new Map<R, string>();
    for (const r of rows) m.set(r, searchable.map((x) => x.text(r)).join("   "));
    return m;
  }, [rows, metas]);
  const searched = useMemo(() => searchRows(rows, deferred.search, (r) => haystack.get(r) ?? ""), [rows, deferred.search, haystack]);
  const filtered = useMemo(() => applyFilters(searched, deferred.filters, (id) => metaById.get(id), today), [searched, deferred.filters, metaById, today]);
  const facet = facets.find((f) => f.id === deferred.facet) ?? null;
  const facetCounts = useMemo(() => facets.map((f) => filtered.filter(f.match).length), [facets, filtered]);
  const inFacet = useMemo(() => (facet ? filtered.filter(facet.match) : filtered), [filtered, facet]);
  const sorted = useMemo(() => {
    const keys = deferred.sort.map((s) => ({ m: metaById.get(s.id), dir: s.dir })).filter((x) => x.m?.sort);
    if (!keys.length) return inFacet;
    return sortRowsByMeta(inFacet, keys as { m: Meta<R>; dir: "asc" | "desc" }[]);
  }, [inFacet, deferred.sort, metaById]);

  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const groupMeta = deferred.groupBy ? metaById.get(deferred.groupBy) : undefined;
  const totalOf = (m: Meta<R>, rs: readonly R[]): ReactNode => {
    const t = m.col.total;
    if (!t) return null;
    if (typeof t === "function") return t(rs);
    const n = aggregate(
      rs.map((r) => m.value(r)),
      t,
    );
    if (n === null) return <span className="ui-browser__total is-none">—</span>;
    return (
      <span className="ui-browser__total" title={`${TOTAL_LABELS[t]} of ${m.name}`}>
        {m.col.formatTotal ? m.col.formatTotal(n) : formatNumber(n)}
      </span>
    );
  };
  const visible = useMemo(() => visibleIds(view.columns), [view.columns]);
  const groups: DataGroup<R>[] | undefined = useMemo(() => {
    if (!groupMeta) return undefined;
    const lead = deferred.sort[0];
    const dir = lead && lead.id === groupMeta.id ? lead.dir : "asc";
    return groupRows(sorted, groupMeta.group, dir, `No ${groupMeta.name.toLowerCase()}`).map((g) => {
      const cells: Partial<Record<string, ReactNode>> = {};
      for (const id of visible) {
        const m = metaById.get(id);
        if (m?.col.total) cells[id] = totalOf(m, g.rows);
      }
      return { key: g.key, label: g.label, rows: g.rows, collapsed: collapsed.has(g.key), cells };
    });
  }, [groupMeta, sorted, deferred.sort, collapsed, visible, metaById]); // eslint-disable-line react-hooks/exhaustive-deps

  const footer = useMemo(() => {
    const cells: Partial<Record<string, ReactNode>> = {};
    let any = false;
    for (const id of visible) {
      const m = metaById.get(id);
      if (m?.col.total) {
        cells[id] = totalOf(m, sorted);
        any = true;
      }
    }
    const first = visible[0];
    if (first && cells[first] == null) cells[first] = <span className="ui-browser__foot-count">{`${formatNumber(sorted.length)} ${nounOf(sorted.length)}`}</span>;
    return any ? cells : null;
  }, [visible, metaById, sorted]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- selection */
  const [selectedRaw, setSelected] = useState<ReadonlySet<string>>(new Set());
  const shownKeys = useMemo(() => sorted.map((r) => String(rowKey(r))), [sorted, rowKey]);
  const selected = useMemo(() => pruneSelection(selectedRaw, shownKeys), [selectedRaw, shownKeys]);
  const selectedRows = useMemo(() => (selected.size ? sorted.filter((r) => selected.has(String(rowKey(r)))) : []), [sorted, selected, rowKey]);
  const clearSelection = () => setSelected(new Set());

  /* ---- the table's columns */
  const tableColumns: DataColumn<R>[] = useMemo(
    () =>
      visible
        .map((id) => metaById.get(id))
        .filter((m): m is Meta<R> => !!m)
        .map((m) => ({ ...m.col, name: m.name, sort: m.sort, width: m.col.width ?? WIDTH[m.kind] })),
    [visible, metaById],
  );

  /* ---- filters */
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [focusRule, setFocusRule] = useState<string | null>(null);
  const filterable = metas.filter((m) => m.filterable);
  const live = liveRuleCount(view.filters, (id) => metaById.get(id)?.kind);
  const setFilters = (f: FilterState) => patch({ filters: f });
  const addRule = (column?: string) => {
    const m = (column && metaById.get(column)) || filterable.find((x) => !view.filters.rules.some((r) => r.column === x.id)) || filterable[0];
    if (!m) return;
    const rule: FilterRule = { id: newId("f"), column: m.id, op: defaultOperator(m.kind) };
    setFilters({ ...view.filters, rules: [...view.filters.rules, rule] });
    setFocusRule(rule.id);
    setFiltersOpen(true);
  };
  const searchRef = useRef<HTMLInputElement>(null);
  useHotkey(searchHotkey || "§never§", () => searchRef.current?.focus(), { enabled: !!searchHotkey });
  const clearAll = () => patch({ search: "", filters: EMPTY_FILTERS, facet: null });

  /* ---- header menus */
  const setSort = (sort: SortSpec[]) => patch({ sort });
  const skipHidden = useMemo(() => new Set(view.columns.hidden), [view.columns.hidden]);
  const headerMenu = (c: DataColumn<R>): MenuSpec | null => {
    const m = metaById.get(c.id);
    if (!m) return null;
    const at = view.sort.findIndex((s) => s.id === c.id);
    const [up, down] = SORT_WORDS[m.kind];
    const pos = visible.indexOf(c.id);
    return {
      title: m.name,
      items: tidy([
        m.sort && { label: up, checked: at >= 0 && view.sort[at].dir === "asc", onSelect: () => setSort([{ id: c.id, dir: "asc" }]) },
        m.sort && { label: down, checked: at >= 0 && view.sort[at].dir === "desc", onSelect: () => setSort([{ id: c.id, dir: "desc" }]) },
        m.sort && at < 0 && view.sort.length > 0 && { label: "Then by this", hint: "Shift-click", onSelect: () => setSort([...view.sort, { id: c.id, dir: c.firstDir ?? "asc" }]) },
        at >= 0 && { label: view.sort.length > 1 ? "Take off the sort" : "Clear the sort", onSelect: () => setSort(view.sort.filter((s) => s.id !== c.id)) },
        { separator: true },
        m.groupable && { label: view.groupBy === c.id ? "Stop grouping" : "Group by this", checked: view.groupBy === c.id, onSelect: () => patch({ groupBy: view.groupBy === c.id ? null : c.id }) },
        m.filterable && { label: "Filter by this…", onSelect: () => addRule(c.id) },
        { separator: true },
        { label: "Move left", disabled: pos <= 0, onSelect: () => patch({ columns: { ...view.columns, order: moveBy(view.columns.order, c.id, -1, skipHidden) } }) },
        { label: "Move right", disabled: pos >= visible.length - 1, onSelect: () => patch({ columns: { ...view.columns, order: moveBy(view.columns.order, c.id, 1, skipHidden) } }) },
        view.columns.widths[c.id] !== undefined && { label: "Reset width", onSelect: () => resize(c.id, null) },
        m.hideable && { label: "Hide column", tone: "danger", onSelect: () => patch({ columns: { ...view.columns, hidden: [...view.columns.hidden, c.id] } }) },
      ]),
    };
  };
  const resize = (id: string, width: number | null) =>
    update((s) => {
      const widths = { ...s.columns.widths };
      if (width === null) delete widths[id];
      else widths[id] = width;
      return { ...s, columns: { ...s.columns, widths } };
    });
  const moveColumn = (id: string, target: string, place: "before" | "after") => patch({ columns: { ...view.columns, order: moveId(view.columns.order, id, target, place) } });

  /* ---- moving rows: only in the app's own order */
  const moveOn = !!onMoveRow && view.sort.length === 0 && !view.groupBy;
  const onMove = (mv: RowMove<R>) => {
    if (!onMoveRow) return;
    const key = (r: R) => String(rowKey(r));
    const rest = rows.filter((r) => key(r) !== key(mv.row));
    const at = rest.findIndex((r) => key(r) === key(mv.target));
    if (at < 0) return;
    rest.splice(at + (mv.place === "after" ? 1 : 0), 0, mv.row);
    onMoveRow({ ...mv, rows: rest });
  };

  /* ---- copy */
  const [copied, setCopied] = useState<string | null>(null);
  const copyRows = (rs: readonly R[], what: string) => {
    const cols = visible.map((id) => metaById.get(id)).filter((m): m is Meta<R> => !!m && (m.col.value !== undefined || m.col.sort !== undefined || m.col.text !== undefined));
    const text = toTsv(
      cols.map((m) => m.name),
      rs.map((r) => cols.map((m) => (m.kind === "text" || m.kind === "enum" ? m.text(r) : plainText(m.value(r))))),
    );
    void navigator.clipboard?.writeText(text).then(
      () => {
        setCopied(what);
        setTimeout(() => setCopied(null), 1800);
      },
      () => setCopied(null),
    );
  };

  /* ---- toolbar pieces */
  const [open, setOpen] = useState<"columns" | "views" | null>(null);
  const columnsBtn = useRef<HTMLButtonElement>(null);
  const viewsBtn = useRef<HTMLButtonElement>(null);
  const groupable = metas.filter((m) => m.groupable);
  const total = rows.length;
  const count = sorted.length;
  const hasNarrowing = view.search.trim() !== "" || live > 0 || view.facet !== null;
  const allFolded = !!groups && groups.length > 0 && groups.every((g) => g.collapsed);

  const emptyMatch = (
    <div className="ui-browser__empty">
      <p>{facet && live === 0 && !view.search.trim() ? `Nothing in ${facet.label}.` : `No ${noun.other} match.`}</p>
      {hasNarrowing && (
        <Button size="sm" onClick={clearAll}>
          Clear search and filters
        </Button>
      )}
    </div>
  );

  return (
    <div className={cx("ui-browser", className)}>
      {facets.length > 0 && (
        <div className="ui-browser__facets" role="group" aria-label="Show">
          <Chip size="sm" pressed={!view.facet} count={formatNumber(filtered.length)} onClick={() => patch({ facet: null })}>
            {allLabel}
          </Chip>
          {facets.map((f, i) => (
            <Chip key={f.id} size="sm" pressed={view.facet === f.id} count={formatNumber(facetCounts[i])} title={f.title} onClick={() => patch({ facet: view.facet === f.id ? null : f.id })}>
              {f.label}
            </Chip>
          ))}
        </div>
      )}

      <div className="ui-browser__bar">
        <div className="ui-browser__search">
          <SearchField ref={searchRef} value={view.search} onChange={(search) => patch({ search })} placeholder={searchPlaceholder} aria-label={`Search ${noun.other}`} title={searchHotkey ? `Search (${searchHotkey})` : undefined} />
        </div>
        <Button size="sm" className={cx(live > 0 && "is-on")} aria-expanded={filtersOpen} aria-controls="ui-browser-filters" onClick={() => (filtersOpen ? setFiltersOpen(false) : view.filters.rules.length ? setFiltersOpen(true) : addRule())} icon={<FilterIcon />}>
          {live ? `Filters · ${live}` : "Filter"}
        </Button>
        {groupable.length > 0 && (
          <Select<string>
            size="sm"
            label="Group rows"
            className="ui-browser__group"
            value={view.groupBy ?? ""}
            options={[{ value: "", label: "No grouping" }, ...groupable.map((m) => ({ value: m.id, label: `Group by ${m.name.toLowerCase()}` }))]}
            onChange={(v) => {
              patch({ groupBy: v || null });
              setCollapsed(new Set());
            }}
          />
        )}
        {groups && groups.length > 1 && (
          <Button size="sm" variant="quiet" onClick={() => setCollapsed(allFolded ? new Set() : new Set(groups.map((g) => g.key)))}>
            {allFolded ? "Unfold all" : "Fold all"}
          </Button>
        )}
        <span className="ui-browser__pop">
          <Button ref={columnsBtn} size="sm" aria-expanded={open === "columns"} aria-haspopup="dialog" onClick={() => setOpen(open === "columns" ? null : "columns")} icon={<ColumnsIcon />}>
            Columns
          </Button>
          {open === "columns" && (
            <Popover label="Columns" anchor={columnsBtn} onClose={() => setOpen(null)}>
              <ColumnsPanel metas={metas} layout={view.columns} onChange={(columns) => patch({ columns })} onReset={() => patch({ columns: defaultState.columns })} />
            </Popover>
          )}
        </span>
        <span className="ui-browser__pop">
          <Button ref={viewsBtn} size="sm" aria-expanded={open === "views"} aria-haspopup="dialog" onClick={() => setOpen(open === "views" ? null : "views")} icon={<ViewsIcon />}>
            <span className="ui-browser__view-name">{applied ? applied.name : "View"}</span>
            {modified && <span className="ui-browser__dot" title="Changed since it was opened" aria-label="changed" />}
          </Button>
          {open === "views" && (
            <Popover label="Views" anchor={viewsBtn} onClose={() => setOpen(null)}>
              <ViewsPanel
                presets={presetViews}
                saved={saved}
                viewId={viewId}
                modified={modified}
                count={count}
                noun={nounOf(count)}
                copied={copied === "all"}
                onOpen={(id) => {
                  openView(id);
                  setOpen(null);
                }}
                onSaveAs={(name) => {
                  const v: SavedView = { id: newId("v"), name, state: view };
                  setSaved([...saved, v]);
                  setViewId(v.id);
                }}
                onUpdate={() => applied && setSaved(saved.map((v) => (v.id === applied.id ? { ...v, state: view } : v)))}
                onDelete={(id) => {
                  setSaved(saved.filter((v) => v.id !== id));
                  if (viewId === id) setViewId(null);
                }}
                onRevert={() => setState(appliedState)}
                onReset={() => {
                  resetView();
                  setOpen(null);
                }}
                onCopy={() => copyRows(sorted, "all")}
              />
            </Popover>
          )}
        </span>
        <span className="ui-browser__count" aria-live="polite">
          {count === total ? `${formatNumber(total)} ${nounOf(total)}` : `${formatNumber(count)} of ${formatNumber(total)} ${nounOf(total)}`}
        </span>
        {actions && <span className="ui-browser__actions">{actions}</span>}
      </div>

      {filtersOpen ? (
        <FilterPanel
          metas={filterable}
          filters={view.filters}
          focusRule={focusRule}
          onFocused={() => setFocusRule(null)}
          onChange={setFilters}
          onAdd={() => addRule()}
          onClose={() => setFiltersOpen(false)}
        />
      ) : (
        live > 0 && (
          <div className="ui-browser__chips" aria-label="Filters">
            {view.filters.match === "any" && live > 1 && <span className="ui-browser__chips-lead">Any of:</span>}
            {view.filters.rules.map((r) => {
              const m = metaById.get(r.column);
              if (!m || !ruleIsComplete(r, m.kind)) return null;
              return (
                <RemovableChip key={r.id} removeLabel="Remove this filter" onRemove={() => setFilters({ ...view.filters, rules: view.filters.rules.filter((x) => x.id !== r.id) })}>
                  <button type="button" className="ui-browser__chip-text" onClick={() => setFiltersOpen(true)}>
                    {describeRule(r, m.name, m.kind, m.label)}
                  </button>
                </RemovableChip>
              );
            })}
          </div>
        )
      )}

      {selectable && selected.size > 0 && (
        <div className="ui-browser__selbar" role="status">
          <strong>{`${formatNumber(selected.size)} selected`}</strong>
          <Button size="sm" onClick={() => copyRows(selectedRows, "selected")}>
            {copied === "selected" ? "Copied" : "Copy"}
          </Button>
          {selectionActions?.(selectedRows, clearSelection)}
          <Button size="sm" variant="quiet" onClick={clearSelection}>
            Clear
          </Button>
        </div>
      )}

      <DataTable<R>
        rows={sorted}
        columns={tableColumns}
        rowKey={rowKey}
        label={label}
        sorts={view.sort}
        onSortsChange={setSort}
        presorted
        groups={groups}
        onToggleGroup={(key) =>
          setCollapsed((c) => {
            const n = new Set(c);
            if (n.has(key)) n.delete(key);
            else n.add(key);
            return n;
          })
        }
        onRowClick={onRowOpen}
        rowMenu={rowMenu}
        headerMenu={headerMenu}
        rowProps={rowProps}
        widths={view.columns.widths}
        onResize={resize}
        onMoveColumn={moveColumn}
        selected={selectable ? selected : undefined}
        onSelectedChange={selectable ? setSelected : undefined}
        onMoveRow={moveOn ? onMove : undefined}
        canMoveRow={canMoveRow}
        canDropRow={canDropRow}
        rowLabel={(r) => (tableColumns[0] ? (metaById.get(tableColumns[0].id)?.text(r) ?? String(rowKey(r))) : String(rowKey(r)))}
        footer={footer}
        pageSize={pageSize}
        empty={total === 0 ? (empty ?? <div className="ui-browser__empty"><p>Nothing here yet.</p></div>) : emptyMatch}
        className="ui-browser__table"
      />
    </div>
  );
}

function sortRowsByMeta<R>(rows: readonly R[], keys: { m: Meta<R>; dir: "asc" | "desc" }[]): R[] {
  return sortRowsBy(
    rows,
    keys.map((k) => ({ value: k.m.sort!, dir: k.dir })),
  );
}

/* -------------------------------------------------------------- popover */

function Popover({ label, anchor, onClose, children }: { label: string; anchor: RefObject<HTMLElement | null>; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const [side, setSide] = useState<"left" | "right">("left");
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.right > window.innerWidth - 8) setSide("right");
    el.querySelector<HTMLElement>("input, select, button")?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor.current?.contains(t)) return;
      // A kit menu or sheet opened from inside stays a part of it.
      if ((t as Element).closest?.(".ui-menu-layer, .ui-menu-backdrop, .ui-drag-ghost")) return;
      close.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      close.current();
      anchor.current?.focus();
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", key);
    };
  }, [anchor]);
  return (
    <div ref={ref} className={cx("ui-browser__popover", side === "right" && "is-right")} role="dialog" aria-label={label}>
      {children}
    </div>
  );
}

/* ---------------------------------------------------------------- filters */

function FilterPanel<R>({ metas, filters, focusRule, onFocused, onChange, onAdd, onClose }: { metas: Meta<R>[]; filters: FilterState; focusRule: string | null; onFocused: () => void; onChange: (f: FilterState) => void; onAdd: () => void; onClose: () => void }) {
  const byId = new Map(metas.map((m) => [m.id, m]));
  const set = (id: string, next: FilterRule | null) => onChange({ ...filters, rules: next ? filters.rules.map((r) => (r.id === id ? next : r)) : filters.rules.filter((r) => r.id !== id) });
  return (
    <div className="ui-browser__filters" id="ui-browser-filters" role="group" aria-label="Filters">
      <div className="ui-browser__filters-head">
        <span>Show rows that match</span>
        <Select<"all" | "any">
          size="sm"
          label="Match"
          value={filters.match}
          options={[
            { value: "all", label: "all" },
            { value: "any", label: "any" },
          ]}
          onChange={(match) => onChange({ ...filters, match })}
        />
        <span>of these</span>
        <span className="ui-browser__spacer" />
        {filters.rules.length > 0 && (
          <Button size="sm" variant="quiet" onClick={() => onChange({ ...filters, rules: [] })}>
            Clear all
          </Button>
        )}
        <IconButton label="Close filters" size="sm" variant="plain" onClick={onClose} icon={<XIcon />} />
      </div>
      {filters.rules.length === 0 && <p className="ui-browser__hint">No filters yet. Add one: a column, how it compares, and a value.</p>}
      <ul className="ui-browser__rules">
        {filters.rules.map((r) => {
          const m = byId.get(r.column) ?? metas[0];
          if (!m) return null;
          return <RuleRow key={r.id} rule={r} meta={m} metas={metas} autoFocus={focusRule === r.id} onFocused={onFocused} onChange={(next) => set(r.id, next)} />;
        })}
      </ul>
      <div className="ui-browser__filters-foot">
        <Button size="sm" onClick={onAdd} icon={<PlusIcon />}>
          Add a filter
        </Button>
      </div>
    </div>
  );
}

function RuleRow<R>({ rule, meta, metas, autoFocus, onFocused, onChange }: { rule: FilterRule; meta: Meta<R>; metas: Meta<R>[]; autoFocus: boolean; onFocused: () => void; onChange: (r: FilterRule | null) => void }) {
  const first = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!autoFocus) return;
    const el = first.current?.querySelector<HTMLElement>(".ui-browser__value input, .ui-browser__value button") ?? first.current?.querySelector<HTMLElement>("select");
    el?.focus({ preventScroll: true });
    onFocused();
  }, [autoFocus]); // eslint-disable-line react-hooks/exhaustive-deps
  const done = ruleIsComplete(rule, meta.kind);
  return (
    <li className={cx("ui-browser__rule", !done && "is-unfinished")}>
      <div ref={first} className="ui-browser__rule-row">
        <Select<string>
          size="sm"
          label="Column"
          className="ui-browser__rule-col"
          value={meta.id}
          options={metas.map((m) => ({ value: m.id, label: m.name }))}
          onChange={(id) => {
            const next = metas.find((m) => m.id === id);
            if (!next) return;
            onChange(fitRule({ id: rule.id, column: id, op: next.kind === meta.kind ? rule.op : defaultOperator(next.kind) }, next.kind));
          }}
        />
        <Select<FilterOp> size="sm" label="Compares" className="ui-browser__rule-op" value={rule.op} options={operatorsFor(meta.kind).map((o) => ({ value: o.op, label: o.label }))} onChange={(op) => onChange({ ...rule, op })} />
        <div className="ui-browser__value">{needsValue(rule.op) && <ValueEditor rule={rule} meta={meta} onChange={onChange} />}</div>
        <IconButton label="Remove this filter" size="sm" variant="plain" onClick={() => onChange(null)} icon={<XIcon />} />
      </div>
    </li>
  );
}

function ValueEditor<R>({ rule, meta, onChange }: { rule: FilterRule; meta: Meta<R>; onChange: (r: FilterRule) => void }) {
  const set = (p: Partial<FilterRule>) => onChange({ ...rule, ...p });
  if (rule.op === "isAny" || rule.op === "isNone") {
    const on = new Set((rule.values ?? []).map((v) => v.toLowerCase()));
    return (
      <div className="ui-browser__choices" role="group" aria-label={`${meta.name} values`}>
        {meta.options.length === 0 && <span className="ui-browser__hint">Nothing to pick from.</span>}
        {meta.options.map((o) => (
          <Chip
            key={o.value}
            size="sm"
            pressed={on.has(o.value.toLowerCase())}
            onClick={() => {
              const values = on.has(o.value.toLowerCase()) ? (rule.values ?? []).filter((v) => v.toLowerCase() !== o.value.toLowerCase()) : [...(rule.values ?? []), o.value];
              set({ values });
            }}
          >
            {o.label}
          </Chip>
        ))}
      </div>
    );
  }
  if (rule.op === "inLast" || rule.op === "inNext") {
    return (
      <span className="ui-browser__pair">
        <TextField value={rule.value ?? ""} onChange={(value) => set({ value })} inputMode="numeric" placeholder="30" aria-label="Days" className="ui-browser__num" />
        <span>days</span>
      </span>
    );
  }
  const type = meta.kind === "date" ? "date" : "text";
  const mode = meta.kind === "number" ? "decimal" : undefined;
  const placeholder = meta.kind === "number" ? "0" : meta.kind === "date" ? undefined : "Text";
  if (rule.op === "between") {
    return (
      <span className="ui-browser__pair">
        <TextField value={rule.value ?? ""} onChange={(value) => set({ value })} type={type} inputMode={mode} placeholder={placeholder} aria-label="From" />
        <span>and</span>
        <TextField value={rule.value2 ?? ""} onChange={(value2) => set({ value2 })} type={type} inputMode={mode} placeholder={placeholder} aria-label="To" />
      </span>
    );
  }
  return <TextField value={rule.value ?? ""} onChange={(value) => set({ value })} type={type} inputMode={mode} placeholder={placeholder} aria-label="Value" clearable={meta.kind === "text"} />;
}

/* ---------------------------------------------------------------- columns */

function ColumnsPanel<R>({ metas, layout, onChange, onReset }: { metas: Meta<R>[]; layout: BrowserViewState["columns"]; onChange: (c: BrowserViewState["columns"]) => void; onReset: () => void }) {
  const byId = new Map(metas.map((m) => [m.id, m]));
  const hidden = new Set(layout.hidden);
  const startDrag = usePointerDrag();
  const list = useRef<HTMLUListElement>(null);
  const [drag, setDrag] = useState<{ id: string; at: { x: number; y: number }; target: string | null; place: "before" | "after" } | null>(null);
  const toggle = (id: string) => onChange({ ...layout, hidden: hidden.has(id) ? layout.hidden.filter((x) => x !== id) : [...layout.hidden, id] });
  const move = (id: string, d: -1 | 1) => onChange({ ...layout, order: moveBy(layout.order, id, d) });
  return (
    <div className="ui-browser__panel">
      <p className="ui-browser__panel-title">Columns</p>
      <p className="ui-browser__hint">Tick to show. Drag to reorder, here or by a header; drag a header's edge to resize.</p>
      <ul ref={list} className="ui-browser__cols">
        {layout.order.map((id, i) => {
          const m = byId.get(id);
          if (!m) return null;
          return (
            <li key={id} data-colitem={id} className={cx(drag?.id === id && "is-dragging", drag?.target === id && `is-drop-${drag.place}`)}>
              <span
                className="ui-browser__grip"
                data-drag-handle
                style={{ touchAction: "none" }}
                aria-hidden="true"
                onPointerDown={(e) => {
                  e.preventDefault();
                  let last: { target: string | null; place: "before" | "after" } = { target: null, place: "before" };
                  startDrag(
                    e,
                    {
                      onStart: () => setDrag({ id, at: { x: e.clientX, y: e.clientY }, ...last }),
                      onMove: (x, y) => {
                        const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("li[data-colitem]");
                        if (el && list.current?.contains(el) && el.dataset.colitem !== id) {
                          const r = el.getBoundingClientRect();
                          last = { target: el.dataset.colitem!, place: dropPlace(y, r.top, r.height) };
                        } else last = { target: null, place: "before" };
                        setDrag({ id, at: { x, y }, ...last });
                      },
                      onEnd: (drop) => {
                        setDrag(null);
                        if (drop && last.target) onChange({ ...layout, order: moveId(layout.order, id, last.target, last.place) });
                      },
                    },
                    4,
                  );
                }}
              >
                <GripIcon />
              </span>
              <label className="ui-browser__col-name">
                <input type="checkbox" className="ui-table__check" checked={!hidden.has(id)} disabled={!m.hideable} onChange={() => toggle(id)} />
                <span>{m.name}</span>
              </label>
              <button type="button" className="ui-browser__nudge" aria-label={`Move ${m.name} up`} disabled={i === 0} onClick={() => move(id, -1)}>
                ↑
              </button>
              <button type="button" className="ui-browser__nudge" aria-label={`Move ${m.name} down`} disabled={i === layout.order.length - 1} onClick={() => move(id, 1)}>
                ↓
              </button>
            </li>
          );
        })}
      </ul>
      <div className="ui-browser__panel-foot">
        <Button size="sm" variant="quiet" onClick={() => onChange({ ...layout, hidden: metas.filter((m) => !m.hideable && hidden.has(m.id)).map((m) => m.id) })}>
          Show all
        </Button>
        <Button size="sm" variant="quiet" onClick={onReset}>
          Reset columns
        </Button>
      </div>
      {drag && <Ghost at={drag.at}>{byId.get(drag.id)?.name}</Ghost>}
    </div>
  );
}

/* ------------------------------------------------------------------ views */

function ViewsPanel({ presets, saved, viewId, modified, count, noun, copied, onOpen, onSaveAs, onUpdate, onDelete, onRevert, onReset, onCopy }: { presets: SavedView[]; saved: SavedView[]; viewId: string | null; modified: boolean; count: number; noun: string; copied: boolean; onOpen: (id: string) => void; onSaveAs: (name: string) => void; onUpdate: () => void; onDelete: (id: string) => void; onRevert: () => void; onReset: () => void; onCopy: () => void }) {
  const [name, setName] = useState("");
  const current = [...presets, ...saved].find((v) => v.id === viewId);
  const isSaved = !!current && saved.some((v) => v.id === current.id);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    onSaveAs(n);
    setName("");
  };
  const item = (v: SavedView, removable: boolean) => (
    <li key={v.id} className="ui-browser__view">
      <button type="button" className={cx("ui-browser__view-open", v.id === viewId && "is-on")} aria-current={v.id === viewId || undefined} onClick={() => onOpen(v.id)}>
        <span>{v.name}</span>
        {v.id === viewId && <span className="ui-browser__view-state">{modified ? "changed" : "open"}</span>}
      </button>
      {removable && <IconButton label={`Delete ${v.name}`} size="sm" variant="plain" onClick={() => onDelete(v.id)} icon={<XIcon />} />}
    </li>
  );
  return (
    <div className="ui-browser__panel">
      {presets.length > 0 && (
        <>
          <p className="ui-browser__panel-title">Views</p>
          <ul className="ui-browser__views">{presets.map((v) => item(v, false))}</ul>
        </>
      )}
      <p className="ui-browser__panel-title">Saved</p>
      {saved.length ? <ul className="ui-browser__views">{saved.map((v) => item(v, true))}</ul> : <p className="ui-browser__hint">Nothing saved yet. A view keeps the search, filters, sorts, grouping and columns.</p>}
      <form className="ui-browser__save" onSubmit={submit}>
        <TextField value={name} onChange={setName} placeholder="Name this view" aria-label="New view's name" />
        <Button size="sm" type="submit" disabled={!name.trim()}>
          Save
        </Button>
      </form>
      <div className="ui-browser__panel-foot is-stack">
        {isSaved && modified && (
          <Button size="sm" variant="quiet" onClick={onUpdate}>
            {`Update “${current!.name}”`}
          </Button>
        )}
        {current && modified && (
          <Button size="sm" variant="quiet" onClick={onRevert}>
            {`Undo changes to “${current.name}”`}
          </Button>
        )}
        <Button size="sm" variant="quiet" onClick={onReset}>
          Reset to the default view
        </Button>
        <Button size="sm" variant="quiet" onClick={onCopy}>
          {copied ? "Copied" : `Copy these ${formatNumber(count)} ${noun}`}
        </Button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ icons */

const FilterIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 6h16M7 12h10M10 18h4" />
  </svg>
);
const ColumnsIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
    <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
    <path d="M9.5 4.5v15M14.5 4.5v15" />
  </svg>
);
const ViewsIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 4l8 4-8 4-8-4 8-4z" />
    <path d="M4 12l8 4 8-4M4 16l8 4 8-4" />
  </svg>
);
const PlusIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 5v14M5 12h14" />
  </svg>
);
const XIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);
const GripIcon = () => (
  <svg width="12" height="16" viewBox="0 0 12 16" aria-hidden="true">
    {[3, 8, 13].map((y) => (
      <g key={y}>
        <circle cx="3.5" cy={y} r="1.4" className="ui-fill" />
        <circle cx="8.5" cy={y} r="1.4" className="ui-fill" />
      </g>
    ))}
  </svg>
);
