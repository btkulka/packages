import { useCallback, useEffect, useRef, useState } from "react";
import { useUi } from "./context.js";

// An html or svg block in a reply, drawn as itself. It sits in a sandboxed
// frame with no scripts (sandbox without allow-scripts: nothing in it runs,
// no forms, no popups) and a CSP that lets it load only images, styles and
// fonts. Being same-origin, the chat can measure it and catch its links.

/** Taller than this, it scrolls inside. */
const MAX_HEIGHT = 600;

const CSP = "default-src 'none'; img-src data: blob: https: file:; style-src 'unsafe-inline' https:; font-src data: https:; media-src data: https: file:";

/** The frame's page: the block, on the chat's colours and type. */
export function markupDoc(code: string, lang: "html" | "svg", look: { ink: string; font: string; mono: string; scheme: string }): string {
  const base = `html{color-scheme:${look.scheme}}html,body{overflow:hidden}body{margin:0;padding:12px;color:${look.ink};font:14px/1.5 ${look.font};overflow-wrap:anywhere}code,pre{font-family:${look.mono}}img,svg,video{max-width:100%;height:auto}a{color:inherit}`;
  const head = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><style>${base}${lang === "svg" ? "body{display:flex;justify-content:center}" : ""}</style>`;
  return `<!doctype html><html><head>${head}</head><body><div id="ck-block" style="display:flow-root">${code}</div></body></html>`;
}

export function MarkupBlock({ code, lang }: { code: string; lang: "html" | "svg" }) {
  const ui = useUi();
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(80);
  const [doc, setDoc] = useState<string>();
  const watch = useRef<ResizeObserver | undefined>(undefined);
  useEffect(() => () => watch.current?.disconnect(), []);

  // The chat's own colours, read off where the frame sits (the kit's tokens), so the block matches the theme.
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const css = getComputedStyle(el);
    const v = (name: string, or: string) => css.getPropertyValue(name).trim() || or;
    setDoc(markupDoc(code, lang, { ink: v("--ck-ink", css.color), font: v("--ck-font", "system-ui, sans-serif"), mono: v("--ck-mono", "monospace"), scheme: css.colorScheme || "normal" }));
  }, [code, lang]);

  const fit = useCallback(() => {
    // The block's own height (a flow-root, so its children's margins count) and the body's padding; past MAX_HEIGHT it scrolls inside.
    const d = frame.current?.contentDocument;
    const block = d?.getElementById("ck-block");
    if (!d || !block) return;
    const pad = parseFloat(getComputedStyle(d.body).paddingTop) + parseFloat(getComputedStyle(d.body).paddingBottom);
    const h = Math.ceil(block.getBoundingClientRect().height + pad);
    d.documentElement.style.overflow = d.body.style.overflow = h > MAX_HEIGHT ? "auto" : "hidden";
    setHeight(Math.min(MAX_HEIGHT, Math.max(24, h)));
  }, []);

  const loaded = useCallback(() => {
    const d = frame.current?.contentDocument;
    if (!d) return;
    fit();
    // Links open the way the chat's do, not inside the frame.
    d.addEventListener("click", (e) => {
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a) return;
      e.preventDefault();
      if (/^(https?:|mailto:)/.test(a.href)) ui.openLink(a.href);
    });
    // It grows as its images come in.
    watch.current?.disconnect();
    watch.current = new ResizeObserver(fit);
    watch.current.observe(d.getElementById("ck-block") ?? d.documentElement);
    d.querySelectorAll("img").forEach((img) => img.addEventListener("load", fit));
    // And again once the chat around it has laid out (a frame measured mid-layout, or while the panel animates in, comes out short).
    requestAnimationFrame(fit);
    for (const ms of [150, 600, 1500]) setTimeout(fit, ms);
  }, [fit, ui]);

  // The frame's width changes (the panel dragged wider, docked or floating): its height follows.
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const w = new ResizeObserver(fit);
    w.observe(el);
    return () => w.disconnect();
  }, [fit]);

  return (
    <iframe
      ref={frame}
      className="ck-markup"
      title={lang === "svg" ? "SVG" : "HTML"}
      sandbox="allow-same-origin"
      srcDoc={doc}
      onLoad={doc ? loaded : undefined}
      style={{ height }}
    />
  );
}
