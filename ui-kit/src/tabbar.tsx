import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cx, useResize } from "./hooks.js";
import { Menu } from "./menu.js";
import { haptic } from "./motion.js";

export interface TabItem<T extends string> {
  id: T;
  label: string;
  icon?: ReactNode;
  /** A count on the tab ("3 to use soon"). */
  badge?: ReactNode;
  badgeLabel?: string;
  /** Extra class on the tab (one shown only on phones). */
  className?: string;
}

export interface TabBarProps<T extends string> {
  items: TabItem<T>[];
  value: T;
  onChange: (id: T) => void;
  label: string;
  /** At the top of the desktop rail (the app's name and icon). */
  brand?: ReactNode;
  /** At the bottom of the desktop rail. */
  footer?: ReactNode;
  /** On a phone, the bar holds only the first this-many sections and a More tab that opens the rest
   *  in a sheet. The rail on a wide screen keeps every section. */
  phoneTabs?: number;
  moreLabel?: string;
  moreIcon?: ReactNode;
  className?: string;
}

const hasBadge = (b: ReactNode) => b !== undefined && b !== null && b !== 0 && b !== false;

/**
 * The app's sections: a floating bar at the bottom of a phone, a rail down the side of a wide
 * screen (900px and up), with a lit pill that glides to the section you're in. Tapping the
 * section you're already in asks it to go back to its top (`onChange` fires again). Seven sections
 * or more don't fit their labels across a phone: the bar shows their icons, with the label only on
 * the section you're in (every label stays for screen readers), or `phoneTabs` keeps the bar to a
 * few and folds the rest under More.
 */
export function TabBar<T extends string>({ items, value, onChange, label, brand, footer, phoneTabs, moreLabel = "More", moreIcon, className }: TabBarProps<T>) {
  const nav = useRef<HTMLElement>(null);
  const moreBtn = useRef<HTMLButtonElement>(null);
  const [pill, setPill] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [ready, setReady] = useState(false);
  const [moreAt, setMoreAt] = useState<DOMRect | null>(null);
  const folded = phoneTabs !== undefined && items.length > phoneTabs + 1 ? items.slice(phoneTabs) : [];
  const foldedOn = folded.some((t) => t.id === value);
  const measure = useCallback(() => {
    // The lit tab that's showing: on a phone, a folded section is lit through More.
    const el = Array.from(nav.current?.querySelectorAll<HTMLElement>(".ui-tab.is-on") ?? []).find((e) => e.offsetWidth > 0);
    if (!el) return setPill(null);
    setPill((p) => (p && p.x === el.offsetLeft && p.y === el.offsetTop && p.w === el.offsetWidth && p.h === el.offsetHeight ? p : { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight }));
  }, []);
  useLayoutEffect(measure, [value, items.length, folded.length, measure]);
  useResize(nav, measure);
  useLayoutEffect(() => {
    const id = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(id);
  }, []);
  const phoneCount = folded.length ? phoneTabs! + 1 : items.length;
  return (
    <nav ref={nav} className={cx("ui-tabbar", ready && "is-ready", phoneCount > 6 && "is-crowded", className)} aria-label={label}>
      {brand && <span className="ui-tabbar__brand">{brand}</span>}
      {pill && <span className="ui-tabbar__pill" aria-hidden="true" style={{ transform: `translate(${pill.x}px, ${pill.y}px)`, width: pill.w, height: pill.h }} />}
      {items.map((t, i) => {
        const on = t.id === value;
        return (
          <button
            key={t.id}
            type="button"
            className={cx("ui-tab", on && "is-on", folded.length > 0 && i >= phoneTabs! && "ui-tab--folded", t.className)}
            aria-current={on ? "page" : undefined}
            onClick={() => {
              if (!on) haptic(4);
              onChange(t.id);
            }}
          >
            {t.icon && <span className="ui-tab__icon">{t.icon}</span>}
            <span className="ui-tab__label">{t.label}</span>
            {hasBadge(t.badge) && (
              <span className="ui-tab__badge" aria-label={t.badgeLabel}>
                {t.badge}
              </span>
            )}
          </button>
        );
      })}
      {folded.length > 0 && (
        <button
          ref={moreBtn}
          type="button"
          className={cx("ui-tab", "ui-tab--more", foldedOn && "is-on")}
          aria-haspopup="menu"
          aria-expanded={moreAt !== null}
          onClick={(e) => {
            haptic(4);
            setMoreAt(e.currentTarget.getBoundingClientRect());
          }}
        >
          {moreIcon && <span className="ui-tab__icon">{moreIcon}</span>}
          <span className="ui-tab__label">{moreLabel}</span>
          {folded.some((t) => hasBadge(t.badge)) && <span className="ui-tab__badge is-dot" aria-hidden="true" />}
        </button>
      )}
      {moreAt && (
        <Menu
          spec={{ items: folded.map((t) => ({ label: t.label, icon: t.icon, hint: hasBadge(t.badge) ? t.badge : undefined, checked: t.id === value, onSelect: () => onChange(t.id) })) }}
          at={moreAt}
          mode="sheet"
          onClose={() => setMoreAt(null)}
          returnFocus={moreBtn.current}
        />
      )}
      {footer && <div className="ui-tabbar__footer">{footer}</div>}
    </nav>
  );
}
