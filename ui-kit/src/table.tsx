import { useEffect, useLayoutEffect, useMemo, useRef, useState, type HTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { clampWidth, dropPlace, rangeKeys, selectionState, setKeys, stepIndex, toggleSort } from "./browser-logic.js";
import { cx, useLatest } from "./hooks.js";
import { sortRows, sortRowsBy, type SortDir, type SortValue } from "./logic.js";
import { useContextMenu, type MenuSpec } from "./menu.js";
import { haptic } from "./motion.js";

export interface DataColumn<R> {
  id: string;
  label: ReactNode;
  /** The cell. */
  render: (row: R) => ReactNode;
  /** What the column sorts by; left out, its header doesn't sort. Rows with no value sort last. */
  sort?: (row: R) => SortValue;
  /** The way a first click sorts it: "desc" for counts and money, where the most is what you're after. Default "asc". */
  firstDir?: SortDir;
  /** "end" for numbers. */
  align?: "start" | "end";
  /** Stays in view while the table scrolls sideways (the first column, the row's name). */
  sticky?: boolean;
  /** Its least width, as CSS ("9rem"). */
  minWidth?: string;
  /** Read out instead of the header when the label is an icon. */
  ariaLabel?: string;
  /** Its width in px when the table is laid out to fixed widths (`widths`). Default 140. */
  width?: number;
  /** A plain name for menus and read-outs, when the label isn't plain text. */
  name?: string;
  /** Shown when the pointer rests on its header. */
  title?: string;
  /** A class on each of its cells. */
  cellClassName?: string;
}

export interface DataSort {
  id: string;
  dir: SortDir;
}

/** Rows under a header row that folds them away; the header can show something under each column (its totals). */
export interface DataGroup<R> {
  key: string;
  label: ReactNode;
  rows: readonly R[];
  collapsed?: boolean;
  /** What the header row shows under each column, by column id. */
  cells?: Partial<Record<string, ReactNode>>;
}

/** A row dropped before or after another. */
export interface RowMove<R> {
  row: R;
  target: R;
  place: "before" | "after";
}

/** Extra attributes for a row's <tr>: an id, a class, data-* and aria-* attributes, a title. */
export type RowAttributes = Omit<HTMLAttributes<HTMLTableRowElement>, "children" | "onClick" | "onKeyDown" | "onFocus"> & { [data: `data-${string}`]: string | number | boolean | undefined };

export interface DataTableProps<R> {
  rows: readonly R[];
  columns: DataColumn<R>[];
  rowKey: (row: R) => string | number;
  /** Names the table for screen readers. */
  label: string;
  /** The sort, when the app keeps it (to remember it); otherwise the table keeps its own from `defaultSort`. */
  sort?: DataSort | null;
  onSort?: (sort: DataSort) => void;
  defaultSort?: DataSort;
  /** Several sorts at once, the first leading: shift-click a header to add it, turn it round, then take it off. Given, the app keeps them. */
  sorts?: readonly DataSort[];
  defaultSorts?: readonly DataSort[];
  onSortsChange?: (sorts: DataSort[]) => void;
  /** The rows come in the order to show (the app sorted them): the headers show and change the sort, the table doesn't reorder. */
  presorted?: boolean;
  /** Rows under headers that fold, in place of `rows` (drawn in the order given). */
  groups?: readonly DataGroup<R>[];
  onToggleGroup?: (key: string) => void;
  /** A row opens (click, tap, Enter). */
  onRowClick?: (row: R) => void;
  /** A row's menu: long press, right-click or the menu key. */
  rowMenu?: (row: R) => MenuSpec | null;
  /** A header's menu: right-click, long press, or the menu key on its button. */
  headerMenu?: (column: DataColumn<R>) => MenuSpec | null;
  /** Extra attributes for a row (an id, a class, data-* for a page's own menus and tooltips). */
  rowProps?: (row: R) => RowAttributes | undefined;
  /** Column widths in px by id: the table lays out to fixed widths (each column's `width` where this has none). */
  widths?: Partial<Record<string, number>>;
  /** Drag a header's right edge to resize (double-click it: null, back to the column's own width). */
  onResize?: (id: string, width: number | null) => void;
  /** Drag a header (with a mouse or pen) onto another to move its column there. */
  onMoveColumn?: (id: string, target: string, place: "before" | "after") => void;
  /** Ticks on the rows and one in the header for every row; shift-click ticks a run. Given, the table shows them. */
  selected?: ReadonlySet<string>;
  onSelectedChange?: (next: Set<string>) => void;
  /** Rows move by a grip (drag, touch included) or Alt+↑/↓, onto another row. */
  onMoveRow?: (move: RowMove<R>) => void;
  canMoveRow?: (row: R) => boolean;
  canDropRow?: (row: R, target: R) => boolean;
  /** What a dragged row's ghost says (default: its key). */
  rowLabel?: (row: R) => string;
  /** A last row that stays at the bottom while the rows scroll: totals, by column id. */
  footer?: Partial<Record<string, ReactNode>> | null;
  /** How many rows to draw before a "Show more" button (default: all). */
  pageSize?: number;
  /** Shown in place of the rows when there are none. */
  empty?: ReactNode;
  className?: string;
}

type Item<R> = { kind: "row"; row: R; key: string; nav: string } | { kind: "group"; group: DataGroup<R>; nav: string };

const GRIP_W = 26;
const CHECK_W = 36;
const DEFAULT_W = 140;
const INTERACTIVE = "a, button, input, select, textarea, label, summary, [contenteditable], [data-no-row-click]";

export const columnName = (c: { id: string; label: ReactNode; name?: string; ariaLabel?: string }): string => c.name ?? (typeof c.label === "string" ? c.label : (c.ariaLabel ?? c.id));

/** The click that ends a drag isn't a click on whatever it ended over. */
function swallowNextClick() {
  const stop = (e: Event) => {
    e.stopPropagation();
    e.preventDefault();
  };
  window.addEventListener("click", stop, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", stop, { capture: true }), 80);
}

export interface DragHandlers {
  onStart: () => void;
  onMove: (x: number, y: number) => void;
  onEnd: (drop: boolean) => void;
}

/** A press that turns into a drag past a few px; Escape or a cancelled pointer drops nothing. (The kit's own; not exported from the package.) */
export function usePointerDrag() {
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), []);
  return (e: ReactPointerEvent<HTMLElement>, h: DragHandlers, slop = 6) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    cleanup.current?.();
    const id = e.pointerId;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let live = false;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      if (!live) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < slop) return;
        live = true;
        document.body.classList.add("ui-dragging");
        haptic(8);
        h.onStart();
      }
      ev.preventDefault();
      h.onMove(ev.clientX, ev.clientY);
    };
    const end = (drop: boolean) => {
      cleanup.current?.();
      if (!live) return;
      document.body.classList.remove("ui-dragging");
      swallowNextClick();
      h.onEnd(drop);
    };
    const up = (ev: PointerEvent) => ev.pointerId === id && end(true);
    const cancel = (ev: PointerEvent) => ev.pointerId === id && end(false);
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        end(false);
      }
    };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
    cleanup.current = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      cleanup.current = null;
    };
  };
}

export function Ghost({ at, children }: { at: { x: number; y: number }; children: ReactNode }) {
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="ui-drag-ghost" style={{ transform: `translate(${at.x}px, ${at.y}px)` }} aria-hidden="true">
      {children}
    </div>,
    document.body,
  );
}

/**
 * A table to look through and sort: each sortable header sorts on a click (again to turn it round; shift-click adds
 * a second sort when the app keeps several), the first column can stay put while the rest scrolls sideways, and the
 * header stays put while the rows scroll. Rows open on a click, tap or Enter, have a menu like any row, and the arrow
 * keys walk them. Given widths, columns can be resized by their header's edge and dragged to a new place; given a
 * selection, rows have ticks; given groups, rows sit under headers that fold; given `onMoveRow`, rows move by a grip.
 * Filtering is the app's (or the DataBrowser's): hand it the rows to show.
 */
export function DataTable<R>(props: DataTableProps<R>) {
  const { rows, columns, rowKey, label, sort, onSort, defaultSort, sorts, defaultSorts, onSortsChange, presorted, groups, onToggleGroup, onRowClick, rowMenu, headerMenu, rowProps, widths, onResize, onMoveColumn, selected, onSelectedChange, onMoveRow, canMoveRow, canDropRow, rowLabel, footer, pageSize, empty, className } = props;
  const multi = sorts !== undefined || defaultSorts !== undefined || onSortsChange !== undefined;
  const [ownSort, setOwnSort] = useState<DataSort | null>(defaultSort ?? null);
  const [ownSorts, setOwnSorts] = useState<DataSort[]>(() => [...(defaultSorts ?? [])]);
  const single = sort !== undefined ? sort : ownSort;
  const current: readonly DataSort[] = multi ? (sorts ?? ownSorts) : single ? [single] : [];
  const byId = useMemo(() => new Map(columns.map((c) => [c.id, c])), [columns]);

  const sortedRows = useMemo(() => {
    if (presorted || groups) return rows;
    const keys = current.map((s) => ({ s, c: byId.get(s.id) })).filter((x) => x.c?.sort);
    if (!keys.length) return [...rows];
    if (keys.length === 1) return sortRows(rows, keys[0].c!.sort!, keys[0].s.dir);
    return sortRowsBy(
      rows,
      keys.map((x) => ({ value: x.c!.sort!, dir: x.s.dir })),
    );
  }, [rows, current, byId, presorted, groups]);

  const keyOf = (r: R) => String(rowKey(r));
  const items: Item<R>[] = useMemo(() => {
    if (!groups) return sortedRows.map((row) => ({ kind: "row" as const, row, key: keyOf(row), nav: `r:${keyOf(row)}` }));
    const out: Item<R>[] = [];
    for (const g of groups) {
      out.push({ kind: "group", group: g, nav: `g:${g.key}` });
      if (!g.collapsed) for (const row of g.rows) out.push({ kind: "row", row, key: keyOf(row), nav: `r:${keyOf(row)}` });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, sortedRows, rowKey]);
  const rowCount = groups ? groups.reduce((n, g) => n + g.rows.length, 0) : sortedRows.length;
  const allRowKeys = useMemo(() => (groups ? groups.flatMap((g) => g.rows.map(keyOf)) : sortedRows.map(keyOf)), [groups, sortedRows]); // eslint-disable-line react-hooks/exhaustive-deps

  const [limit, setLimit] = useState(pageSize ?? Infinity);
  const shown = items.slice(0, limit);

  const selectable = !!selected && !!onSelectedChange;
  const anchor = useRef<string | null>(null);
  const movable = !!onMoveRow;
  const fixed = widths !== undefined;
  const widthOf = (c: DataColumn<R>) => clampWidth(widths?.[c.id] ?? c.width ?? DEFAULT_W, 40, 2000);
  const lead = (movable ? GRIP_W : 0) + (selectable ? CHECK_W : 0);
  const stickyLeft = useMemo(() => {
    const left = new Map<string, number>();
    let x = lead;
    for (const c of columns) {
      if (!c.sticky) continue;
      left.set(c.id, x);
      x += fixed ? widthOf(c) : 0;
    }
    return left;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [columns, lead, fixed, widths]);
  const minTable = fixed ? lead + columns.reduce((n, c) => n + widthOf(c), 0) : undefined;

  /* ---- sorting by the headers */
  const sortBy = (c: DataColumn<R>, add: boolean) => {
    if (multi) {
      const next = toggleSort(current, c.id, c.firstDir ?? "asc", add);
      if (sorts === undefined) setOwnSorts(next);
      onSortsChange?.(next);
      return;
    }
    const dir: SortDir = single?.id === c.id ? (single.dir === "asc" ? "desc" : "asc") : (c.firstDir ?? "asc");
    const next = { id: c.id, dir };
    if (sort === undefined) setOwnSort(next);
    onSort?.(next);
  };

  /* ---- keyboard focus: one row (or group header) takes Tab; the arrows walk the rest */
  const body = useRef<HTMLTableSectionElement>(null);
  const [focusNav, setFocusNav] = useState<string | null>(null);
  const wantFocus = useRef(false);
  const focusIndex = Math.max(0, shown.findIndex((it) => it.nav === focusNav));
  const tabNav = shown[focusIndex]?.nav;
  useLayoutEffect(() => {
    if (!wantFocus.current) return;
    wantFocus.current = false;
    const el = body.current?.querySelector<HTMLElement>(`[data-nav="${CSS.escape(focusNav ?? "")}"]`);
    if (el) {
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: "nearest" });
    }
  });
  const goTo = (nav: string) => {
    wantFocus.current = true;
    setFocusNav(nav);
  };

  const select = (keys: string[], on: boolean) => onSelectedChange?.(setKeys(selected ?? new Set(), keys, on));
  const toggleRow = (key: string, shift: boolean) => {
    if (!selectable) return;
    const on = !selected!.has(key);
    if (shift && anchor.current) select(rangeKeys(allRowKeys, anchor.current, key), selected!.has(anchor.current));
    else select([key], on);
    anchor.current = key;
  };

  const neighbour = (from: number, dir: 1 | -1): Item<R> | null => {
    for (let i = from + dir; i >= 0 && i < items.length; i += dir) if (items[i].kind === "row") return items[i];
    return null;
  };
  const moveRowBy = (it: Item<R> & { kind: "row" }, dir: 1 | -1) => {
    const at = items.indexOf(it);
    const n = neighbour(at, dir);
    if (!n || n.kind !== "row" || !onMoveRow) return;
    if (canMoveRow && !canMoveRow(it.row)) return;
    if (canDropRow && !canDropRow(it.row, n.row)) return;
    onMoveRow({ row: it.row, target: n.row, place: dir < 0 ? "before" : "after" });
    goTo(it.nav);
  };

  const onBodyKey = (e: ReactKeyboardEvent<HTMLTableSectionElement>) => {
    const tr = e.target as HTMLElement;
    const nav = tr.getAttribute?.("data-nav");
    if (!nav) return;
    const idx = shown.findIndex((it) => it.nav === nav);
    const it = shown[idx];
    if (!it) return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      if (it.kind === "row" && movable) {
        e.preventDefault();
        moveRowBy(it, e.key === "ArrowUp" ? -1 : 1);
      }
      return;
    }
    const step = stepIndex(idx, e.key, shown.length);
    if (step !== null && !mod && !e.altKey) {
      e.preventDefault();
      const to = shown[step];
      goTo(to.nav);
      if (e.shiftKey && selectable && it.kind === "row" && to.kind === "row") {
        anchor.current = anchor.current ?? it.key;
        select(rangeKeys(allRowKeys, anchor.current, to.key), true);
      }
      return;
    }
    if (mod && e.key.toLowerCase() === "a" && selectable) {
      e.preventDefault();
      select(allRowKeys, true);
      return;
    }
    if (e.key === "Escape" && selectable && selected!.size) {
      e.preventDefault();
      onSelectedChange!(new Set());
      return;
    }
    if (it.kind === "group") {
      if (e.key === "Enter" || e.key === " " || (e.key === "ArrowLeft" && !it.group.collapsed) || (e.key === "ArrowRight" && it.group.collapsed)) {
        e.preventDefault();
        onToggleGroup?.(it.group.key);
      }
      return;
    }
    if (e.key === "Enter" && onRowClick) {
      e.preventDefault();
      onRowClick(it.row);
    } else if (e.key === " " && selectable) {
      e.preventDefault();
      toggleRow(it.key, e.shiftKey);
    }
  };

  /* ---- dragging a header to move its column */
  const startDrag = usePointerDrag();
  const [colDrag, setColDrag] = useState<{ id: string; at: { x: number; y: number }; target: string | null; place: "before" | "after" } | null>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const dragColumn = (e: ReactPointerEvent<HTMLElement>, c: DataColumn<R>) => {
    if (!onMoveColumn || e.pointerType === "touch") return;
    let last: { target: string | null; place: "before" | "after" } = { target: null, place: "before" };
    startDrag(e, {
      onStart: () => setColDrag({ id: c.id, at: { x: e.clientX, y: e.clientY }, target: null, place: "before" }),
      onMove: (x, y) => {
        const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("th[data-col]");
        const ok = el && tableRef.current?.contains(el) && el.dataset.col !== c.id;
        if (ok) {
          const r = el.getBoundingClientRect();
          last = { target: el.dataset.col!, place: dropPlace(x, r.left, r.width) };
        } else last = { target: null, place: "before" };
        setColDrag({ id: c.id, at: { x, y }, ...last });
      },
      onEnd: (drop) => {
        setColDrag(null);
        if (drop && last.target) onMoveColumn(c.id, last.target, last.place);
      },
    });
  };

  /* ---- dragging a row by its grip */
  const wrap = useRef<HTMLDivElement>(null);
  const [rowDrag, setRowDrag] = useState<{ key: string; label: string; at: { x: number; y: number }; target: string | null; place: "before" | "after" } | null>(null);
  const rowsByKey = useMemo(() => new Map(items.filter((i): i is Item<R> & { kind: "row" } => i.kind === "row").map((i) => [i.key, i.row])), [items]);
  const dragRow = (e: ReactPointerEvent<HTMLElement>, row: R) => {
    if (!onMoveRow) return;
    e.stopPropagation();
    e.preventDefault();
    const key = keyOf(row);
    const name = rowLabel ? rowLabel(row) : key;
    let last: { target: string | null; place: "before" | "after" } = { target: null, place: "before" };
    startDrag(
      e,
      {
        onStart: () => setRowDrag({ key, label: name, at: { x: e.clientX, y: e.clientY }, target: null, place: "before" }),
        onMove: (x, y) => {
          const w = wrap.current?.getBoundingClientRect();
          if (w && wrap.current) {
            if (y < w.top + 56) wrap.current.scrollTop -= 14;
            else if (y > w.bottom - 40) wrap.current.scrollTop += 14;
          }
          const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("tr[data-row]");
          const target = el && body.current?.contains(el) ? el.dataset.row! : null;
          const t = target && target !== key ? rowsByKey.get(target) : undefined;
          if (t !== undefined && (!canDropRow || canDropRow(row, t))) {
            const r = el!.getBoundingClientRect();
            last = { target, place: dropPlace(y, r.top, r.height) };
          } else last = { target: null, place: "before" };
          setRowDrag({ key, label: name, at: { x, y }, ...last });
        },
        onEnd: (drop) => {
          setRowDrag(null);
          const t = last.target ? rowsByKey.get(last.target) : undefined;
          if (drop && t !== undefined) {
            onMoveRow({ row, target: t, place: last.place });
            goTo(`r:${key}`);
          }
        },
      },
      4,
    );
  };

  const headState = selectable ? selectionState(allRowKeys, selected!) : "none";
  const leadCells = (kind: "th" | "td", content?: { check?: ReactNode; grip?: ReactNode }) => {
    const Tag = kind;
    return (
      <>
        {movable && (
          <Tag className="ui-table__lead ui-table__grip-cell" style={{ left: 0 }}>
            {content?.grip}
          </Tag>
        )}
        {selectable && (
          <Tag className="ui-table__lead ui-table__check-cell" style={{ left: movable ? GRIP_W : 0 }}>
            {content?.check}
          </Tag>
        )}
      </>
    );
  };
  const cellStyle = (c: DataColumn<R>) => (c.sticky ? { left: stickyLeft.get(c.id) ?? 0 } : undefined);
  const filler = fixed ? <td className="ui-table__filler" aria-hidden="true" /> : null;

  return (
    <div ref={wrap} className={cx("ui-table-wrap", className)} role="region" aria-label={label} tabIndex={0}>
      <table
        ref={tableRef}
        className={cx("ui-table", fixed && "is-fixed", selectable && "is-selectable", movable && "is-movable")}
        role={selectable ? "grid" : undefined}
        aria-multiselectable={selectable || undefined}
        aria-rowcount={rowCount + 1}
        style={minTable ? { minWidth: minTable } : undefined}
      >
        {fixed && (
          <colgroup>
            {movable && <col style={{ width: GRIP_W }} />}
            {selectable && <col style={{ width: CHECK_W }} />}
            {columns.map((c) => (
              <col key={c.id} style={{ width: widthOf(c) }} />
            ))}
            <col className="ui-table__filler" />
          </colgroup>
        )}
        <thead>
          <tr>
            {leadCells("th", {
              check: selectable ? <HeadCheck state={headState} label="Select every row" onChange={() => select(allRowKeys, headState !== "all")} /> : undefined,
              grip: movable ? <span className="ui-sr-only">Move</span> : undefined,
            })}
            {columns.map((c) => (
              <HeadCell
                key={c.id}
                column={c}
                sortIndex={current.findIndex((s) => s.id === c.id)}
                dir={current.find((s) => s.id === c.id)?.dir}
                many={current.length > 1}
                style={cellStyle(c)}
                menu={headerMenu}
                onSort={(add) => sortBy(c, add)}
                resizable={fixed && !!onResize}
                onResize={onResize}
                onDragStart={onMoveColumn ? (e) => dragColumn(e, c) : undefined}
                dragging={colDrag?.id === c.id}
                drop={colDrag?.target === c.id ? colDrag.place : null}
              />
            ))}
            {fixed && <th className="ui-table__filler" aria-hidden="true" />}
          </tr>
        </thead>
        <tbody ref={body} onKeyDown={onBodyKey}>
          {shown.map((it) => {
            if (it.kind === "group") {
              const g = it.group;
              const keys = g.rows.map(keyOf);
              const gs = selectable ? selectionState(keys, selected!) : "none";
              return (
                <tr
                  key={it.nav}
                  data-nav={it.nav}
                  className={cx("ui-table__group", g.collapsed && "is-collapsed")}
                  aria-expanded={!g.collapsed}
                  tabIndex={it.nav === tabNav ? 0 : -1}
                  onFocus={(e) => e.target === e.currentTarget && setFocusNav(it.nav)}
                  onClick={(e) => {
                    if ((e.target as Element).closest(INTERACTIVE)) return;
                    onToggleGroup?.(g.key);
                  }}
                >
                  {leadCells("td", { check: selectable ? <HeadCheck state={gs} label="Select this group" onChange={() => select(keys, gs !== "all")} /> : undefined })}
                  {columns.map((c, i) =>
                    i === 0 ? (
                      <th key={c.id} scope="rowgroup" className={cx(c.sticky && "is-sticky", "ui-table__group-head")} style={cellStyle(c)}>
                        <button type="button" className="ui-table__fold" aria-label={g.collapsed ? "Show these rows" : "Fold these rows away"} onClick={() => onToggleGroup?.(g.key)} tabIndex={-1}>
                          <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M9 6l6 6-6 6" />
                          </svg>
                        </button>
                        <span className="ui-table__group-label">{g.label}</span>
                        <span className="ui-table__group-count">{g.rows.length}</span>
                      </th>
                    ) : (
                      <td key={c.id} className={cx(c.sticky && "is-sticky", c.align === "end" && "is-end")} style={cellStyle(c)}>
                        {g.cells?.[c.id]}
                      </td>
                    ),
                  )}
                  {filler}
                </tr>
              );
            }
            const { row, key } = it;
            const canMove = movable && (!canMoveRow || canMoveRow(row));
            return (
              <DataRow
                key={it.nav}
                row={row}
                rowKeyText={key}
                nav={it.nav}
                columns={columns}
                cellStyle={cellStyle}
                tabbable={it.nav === tabNav}
                onFocusRow={() => setFocusNav(it.nav)}
                onRowClick={onRowClick}
                rowMenu={rowMenu}
                extra={rowProps?.(row)}
                isSelected={selectable ? selected!.has(key) : undefined}
                lead={leadCells("td", {
                  grip: canMove ? (
                    <span className="ui-table__grip" data-drag-handle onPointerDown={(e) => dragRow(e, row)} style={{ touchAction: "none" }} title="Drag to move (or Alt+↑/↓)" aria-hidden="true">
                      <svg width="12" height="16" viewBox="0 0 12 16" aria-hidden="true">
                        {[3, 8, 13].map((y) => (
                          <g key={y}>
                            <circle cx="3.5" cy={y} r="1.4" className="ui-fill" />
                            <circle cx="8.5" cy={y} r="1.4" className="ui-fill" />
                          </g>
                        ))}
                      </svg>
                    </span>
                  ) : undefined,
                  check: selectable ? (
                    <input
                      type="checkbox"
                      className="ui-table__check"
                      checked={selected!.has(key)}
                      aria-label="Select row"
                      onChange={() => {}}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleRow(key, e.shiftKey);
                      }}
                    />
                  ) : undefined,
                })}
                filler={filler}
                dragging={rowDrag?.key === key}
                drop={rowDrag?.target === key ? rowDrag.place : null}
              />
            );
          })}
        </tbody>
        {footer && rowCount > 0 && (
          <tfoot>
            <tr className="ui-table__foot">
              {leadCells("td")}
              {columns.map((c) => (
                <td key={c.id} className={cx(c.sticky && "is-sticky", c.align === "end" && "is-end")} style={cellStyle(c)}>
                  {footer[c.id]}
                </td>
              ))}
              {filler}
            </tr>
          </tfoot>
        )}
      </table>
      {shown.length < items.length && (
        <div className="ui-table__more">
          <button type="button" className="ui-btn ui-btn--sm" onClick={() => setLimit((n) => n + (pageSize ?? 100))}>
            Show {Math.min(pageSize ?? 100, items.length - shown.length)} more
          </button>
          <span>
            {items.length - shown.length} not drawn yet
          </span>
        </div>
      )}
      {rowCount === 0 && empty && <div className="ui-table__empty">{empty}</div>}
      {colDrag && <Ghost at={colDrag.at}>{columnName(byId.get(colDrag.id)!)}</Ghost>}
      {rowDrag && <Ghost at={rowDrag.at}>{rowDrag.label}</Ghost>}
    </div>
  );
}

function HeadCheck({ state, label, onChange }: { state: "none" | "some" | "all"; label: string; onChange: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === "some";
  }, [state]);
  return <input ref={ref} type="checkbox" className="ui-table__check" checked={state === "all"} aria-label={label} onChange={onChange} onClick={(e) => e.stopPropagation()} />;
}

interface HeadCellProps<R> {
  column: DataColumn<R>;
  sortIndex: number;
  dir: SortDir | undefined;
  many: boolean;
  style?: { left: number };
  menu?: (column: DataColumn<R>) => MenuSpec | null;
  onSort: (add: boolean) => void;
  resizable: boolean;
  onResize?: (id: string, width: number | null) => void;
  onDragStart?: (e: ReactPointerEvent<HTMLElement>) => void;
  dragging: boolean;
  drop: "before" | "after" | null;
}

function HeadCell<R>({ column: c, sortIndex, dir, many, style, menu, onSort, resizable, onResize, onDragStart, dragging, drop }: HeadCellProps<R>) {
  const cm = useContextMenu(() => (menu ? menu(c) : null), { disabled: !menu });
  const th = useRef<HTMLTableCellElement>(null);
  const resize = useLatest(onResize);
  const on = sortIndex >= 0 && Boolean(c.sort);
  const startResize = (e: ReactPointerEvent<HTMLSpanElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = th.current?.getBoundingClientRect().width ?? c.width ?? DEFAULT_W;
    const id = e.pointerId;
    document.body.classList.add("ui-resizing");
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      resize.current?.(c.id, clampWidth(w0 + ev.clientX - x0));
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      document.body.classList.remove("ui-resizing");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      swallowNextClick();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  const bind = menu ? cm.bind : null;
  return (
    <th
      ref={th}
      scope="col"
      data-col={c.id}
      className={cx(c.sticky && "is-sticky", c.align === "end" && "is-end", on && "is-sorted", onDragStart && "is-movable", dragging && "is-dragging", drop && `is-drop-${drop}`)}
      style={{ ...(c.minWidth && !resizable ? { minWidth: c.minWidth } : null), ...style }}
      aria-sort={on ? (dir === "asc" ? "ascending" : "descending") : c.sort ? "none" : undefined}
      aria-label={c.ariaLabel}
      title={c.title}
      {...(bind ?? {})}
      onPointerDown={(e) => {
        bind?.onPointerDown(e);
        onDragStart?.(e);
      }}
    >
      {c.sort ? (
        <button type="button" className="ui-table__sort" onClick={(e: ReactMouseEvent) => onSort(e.shiftKey)} title={c.title ?? (many || on ? undefined : "Sort (shift-click to add a second sort)")}>
          <span className="ui-table__label">{c.label}</span>
          <span className="ui-table__arrow" aria-hidden="true">
            {on ? (dir === "asc" ? "↑" : "↓") : "↕"}
          </span>
          {on && many && <span className="ui-table__sort-n" aria-label={`sort ${sortIndex + 1}`}>{sortIndex + 1}</span>}
        </button>
      ) : (
        <span className="ui-table__label">{c.label}</span>
      )}
      {resizable && <span className="ui-table__resize" role="separator" aria-orientation="vertical" aria-label={`Resize ${columnName(c)}`} onPointerDown={startResize} onDoubleClick={() => onResize?.(c.id, null)} onClick={(e) => e.stopPropagation()} />}
      {menu && cm.menu}
    </th>
  );
}

interface DataRowProps<R> {
  row: R;
  rowKeyText: string;
  nav: string;
  columns: DataColumn<R>[];
  cellStyle: (c: DataColumn<R>) => { left: number } | undefined;
  tabbable: boolean;
  onFocusRow: () => void;
  onRowClick?: (row: R) => void;
  rowMenu?: (row: R) => MenuSpec | null;
  extra?: RowAttributes;
  isSelected?: boolean;
  lead: ReactNode;
  filler: ReactNode;
  dragging: boolean;
  drop: "before" | "after" | null;
}

function DataRow<R>({ row, rowKeyText, nav, columns, cellStyle, tabbable, onFocusRow, onRowClick, rowMenu, extra, isSelected, lead, filler, dragging, drop }: DataRowProps<R>) {
  const cm = useContextMenu(() => (rowMenu ? rowMenu(row) : null), { disabled: !rowMenu });
  const { className: extraClass, ...rest } = extra ?? {};
  return (
    <tr
      {...rest}
      data-row={rowKeyText}
      data-nav={nav}
      className={cx(extraClass, onRowClick && "is-clickable", isSelected && "is-selected", dragging && "is-dragging", drop && `is-drop-${drop}`)}
      aria-selected={isSelected}
      tabIndex={tabbable ? 0 : -1}
      onFocus={(e) => e.target === e.currentTarget && onFocusRow()}
      onClick={(e) => {
        const t = e.target as Element;
        const hit = t.closest(INTERACTIVE);
        if (hit && e.currentTarget.contains(hit)) return;
        const sel = typeof window !== "undefined" ? window.getSelection?.() : null;
        if (sel && !sel.isCollapsed && e.currentTarget.contains(sel.anchorNode)) return;
        onFocusRow();
        onRowClick?.(row);
      }}
      {...(rowMenu ? cm.bind : {})}
    >
      {lead}
      {columns.map((c, i) =>
        i === 0 ? (
          <th key={c.id} scope="row" className={cx(c.sticky && "is-sticky", c.align === "end" && "is-end", c.cellClassName)} style={cellStyle(c)}>
            {c.render(row)}
            {rowMenu && cm.menu}
          </th>
        ) : (
          <td key={c.id} className={cx(c.sticky && "is-sticky", c.align === "end" && "is-end", c.cellClassName)} style={cellStyle(c)}>
            {c.render(row)}
          </td>
        ),
      )}
      {filler}
    </tr>
  );
}
