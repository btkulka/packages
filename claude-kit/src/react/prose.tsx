import { memo, useState, type ReactNode } from "react";
import { useUi, type ClaudeUi } from "./context.js";
import { Carousel, Thumb } from "./images.js";
import { INLINE, isItalic, place, TASK, type List } from "./markdown.js";
import { MarkupBlock } from "./markup.js";
import { AudioList } from "./audio.js";
import { audioRun, imageRun, mdSrc } from "./picks.js";

// Claude's markdown, as far as a chat needs it: code blocks with Copy (an
// html or svg one drawn live), headings, lists (nested, task lists), quotes,
// rules, tables, paragraphs, inline code, bold, italics, strikethrough, links
// and images (two or more in a row a carousel to pick from).

const PATH = /^[A-Za-z]:[\\/][^\s:*?"<>|]+(?::(\d+))?$/;
/** A bare path in prose (D:\x\y or D:/x/y.ts), its trailing sentence punctuation left out. */
const BARE = /^([A-Za-z]:[\\/][^\s`*?"<>|()[\]]*?)([.,;:!?]*)$/;

/** A path in a reply as a button: a click opens it in the app's editor (ui.openPath, at its line); Ctrl+click, Cmd+click or a middle click shows it where files live (ui.openFolder). */
export function PathButton({ text, file, line, ui }: { text: string; file: string; line?: number; ui: ClaudeUi }) {
  const toFolder = (e: { ctrlKey: boolean; metaKey: boolean; button?: number }) => !!ui.openFolder && (e.ctrlKey || e.metaKey || e.button === 1);
  const title = ui.openPath && ui.openFolder ? "Open (Ctrl+click: show in Explorer)" : ui.openFolder ? "Show in Explorer" : "Open";
  return (
    <button
      type="button"
      className="ck-path"
      title={title}
      onClick={(e) => (toFolder(e) || !ui.openPath ? ui.openFolder?.(file) : ui.openPath(file, line))}
      onAuxClick={(e) => e.button === 1 && (e.preventDefault(), ui.openFolder?.(file))}
    >
      {text}
    </button>
  );
}

/** Inline code, bold, italics, strikethrough, links, images (![what](a path or address)); a path in code, or bare in the text, opens through the app (ui.openPath at its line; ui.openFolder on Ctrl+click) when it gives a way to. */
function inline(text: string, ui: ClaudeUi): ReactNode[] {
  const paths = (ui.openPath || ui.openFolder) && !ui.phone;
  return text.split(INLINE).map((t, i) => {
    const img = /^!\[([^\]\n]*)\]\(([^)\n]+)\)$/.exec(t);
    if (img) return <Thumb key={i} pic={{ ref: mdSrc(img[2]), alt: img[1] || undefined }} size="lg" />;
    if (t.startsWith("`") && t.endsWith("`") && t.length > 2) {
      const code = t.slice(1, -1);
      const p = paths ? PATH.exec(code) : null;
      if (!p) return <code key={i}>{code}</code>;
      const file = p[1] ? code.slice(0, code.lastIndexOf(":")) : code;
      return <PathButton key={i} text={code} file={file} line={p[1] ? Number(p[1]) : undefined} ui={ui} />;
    }
    const bare = paths ? BARE.exec(t) : null;
    if (bare && bare[1].length > 3)
      return (
        <span key={i}>
          <PathButton text={bare[1]} file={bare[1]} ui={ui} />
          {bare[2]}
        </span>
      );
    if (t.startsWith("**") && t.endsWith("**") && t.length > 4) return <strong key={i}>{inline(t.slice(2, -2), ui)}</strong>;
    if (t.startsWith("~~") && t.endsWith("~~") && t.length > 4) return <del key={i}>{inline(t.slice(2, -2), ui)}</del>;
    if (isItalic(t)) return <em key={i}>{inline(t.slice(1, -1), ui)}</em>;
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(t);
    // A bare address leaves the sentence's full stop or comma out: "http://localhost:1974." is a file name to Windows.
    const bareUrl = link ? null : /^(https?:\/\/.*?)([.,;:!?'"]*)$/.exec(t);
    const href = link ? link[2] : bareUrl?.[1];
    if (href)
      return (
        <span key={i}>
          <a href={href} onClick={(e) => (e.preventDefault(), ui.openLink(href))}>
            {link ? link[1] : href}
          </a>
          {bareUrl?.[2]}
        </span>
      );
    return t;
  });
}

/** Copy, on a code block, a reply shown plain or a live markup block. */
export function CopyChip({ text, className = "ck-chip ck-copy" }: { text: string; className?: string }) {
  const ui = useUi();
  return (
    <button
      type="button"
      className={className}
      onClick={() =>
        void ui.copy(text).then(
          () => ui.toast("Copied"),
          (e) => ui.toast(ui.errorText(e)),
        )
      }
    >
      Copy
    </button>
  );
}

function CodeBlock({ code }: { code: string }) {
  return (
    <div className="ck-codewrap">
      <pre className="ck-code">
        <code>{code}</code>
      </pre>
      <CopyChip text={code} />
    </div>
  );
}

/** A reply as Claude wrote it, its markdown not drawn. */
export function PlainText({ text }: { text: string }) {
  return (
    <div className="ck-codewrap">
      <pre className="ck-plain">{text}</pre>
      <CopyChip text={text} />
    </div>
  );
}

/** An html or svg block drawn live (markup.tsx), or as its code (its Code chip). */
function LiveBlock({ code, lang }: { code: string; lang: "html" | "svg" }) {
  const [asCode, setAsCode] = useState(false);
  return (
    <div className="ck-markupwrap">
      {asCode ? (
        <pre className="ck-code">
          <code>{code}</code>
        </pre>
      ) : (
        <MarkupBlock code={code} lang={lang} />
      )}
      <div className="ck-markupchips">
        <button type="button" className="ck-chip" onClick={() => setAsCode(!asCode)}>
          {asCode ? "Preview" : "Code"}
        </button>
        <CopyChip text={code} className="ck-chip" />
      </div>
    </div>
  );
}

function ListView({ list, ui }: { list: List; ui: ClaudeUi }) {
  const items = list.items.map((it, i) => {
    const task = TASK.exec(it.text);
    return (
      <li key={i} className={task ? "ck-task" : undefined}>
        {task ? (
          <>
            <input type="checkbox" checked={task[1] !== " "} readOnly tabIndex={-1} />
            <span>{inline(task[2], ui)}</span>
          </>
        ) : (
          inline(it.text, ui)
        )}
        {it.sub && <ListView list={it.sub} ui={ui} />}
      </li>
    );
  });
  return list.ordered ? <ol>{items}</ol> : <ul className={list.items.some((it) => TASK.test(it.text)) ? "ck-tasks" : undefined}>{items}</ul>;
}

/** Claude's markdown, as far as a chat needs it: code blocks (html and svg drawn live), headings, lists, quotes, rules, tables, paragraphs, image carousels. Drawn again only when its text changes. */
export const Prose = memo(function Prose({ text }: { text: string }) {
  const ui = useUi();
  const out: ReactNode[] = [];
  const lines = text.split("\n");
  let para: string[] = [];
  let list: List | null = null;
  const flush = () => {
    if (para.length) out.push(<p key={out.length}>{inline(para.join("\n"), ui)}</p>);
    if (list) out.push(<ListView key={out.length} list={list} ui={ui} />);
    para = [];
    list = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s*```\s*([\w+-]*)/.exec(line);
    if (fence) {
      flush();
      const body: string[] = [];
      while (++i < lines.length && !/^\s*```\s*$/.test(lines[i])) body.push(lines[i]);
      const lang = fence[1].toLowerCase();
      // Still being written (no closing fence yet), it stays code until it's whole.
      const live = i < lines.length && (lang === "html" || lang === "svg") ? lang : undefined;
      out.push(live ? <LiveBlock key={out.length} code={body.join("\n")} lang={live} /> : <CodeBlock key={out.length} code={body.join("\n")} />);
      continue;
    }
    // A rule: three or more -, * or _ alone on a line.
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      out.push(<hr key={out.length} className="ck-rule" />);
      continue;
    }
    // A quote: its lines, drawn as markdown of their own.
    if (/^\s{0,3}>/.test(line)) {
      flush();
      const quoted = [line];
      while (i + 1 < lines.length && /^\s{0,3}>/.test(lines[i + 1])) quoted.push(lines[++i]);
      out.push(
        <blockquote key={out.length} className="ck-quote">
          <Prose text={quoted.map((q) => q.replace(/^\s{0,3}>\s?/, "")).join("\n")} />
        </blockquote>,
      );
      continue;
    }
    // A table: a |…| row (its rule row may still be on its way as it streams), or any row with a pipe when a rule row follows it.
    if (isRow(line) || (inTable(line) && i + 1 < lines.length && isRule(lines[i + 1]))) {
      flush();
      const rows = [line];
      while (i + 1 < lines.length && inTable(lines[i + 1])) rows.push(lines[++i]);
      out.push(<Table key={out.length} rows={rows} ui={ui} />);
      continue;
    }
    // Lines of only audio (![what](clip.mp3) or [what](clip.mp3)): a player each, one under another.
    const clips = audioRun(lines, i);
    if (clips) {
      flush();
      out.push(<AudioList key={out.length} clips={clips.clips} />);
      i = clips.end;
      continue;
    }
    // Two or more images in a row, blank lines between them or not: one carousel (picks.ts's imageRun). One stays a picture of its own.
    const run = imageRun(lines, i);
    if (run && run.pics.length > 1) {
      flush();
      out.push(<Carousel key={out.length} pics={run.pics} />);
      i = run.end;
      continue;
    }
    const h = /^#{1,6}\s+(.*)$/.exec(line);
    if (h) {
      flush();
      out.push(
        <p key={out.length} className="ck-h">
          {inline(h[1], ui)}
        </p>,
      );
      continue;
    }
    const li = /^(\s*)([-*+•]|\d+[.)])\s+(.*)$/.exec(line);
    if (li) {
      const ordered = /\d/.test(li[2]);
      const indent = li[1].replace(/\t/g, "    ").length;
      if (para.length || (list && indent < list.indent + 2 && list.ordered !== ordered)) flush();
      list ??= { ordered, indent, items: [] };
      place(list, indent, ordered).items.push({ text: li[3] });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    if (list) {
      // A wrapped list item: onto the last item, however deep.
      if (/^\s{2,}/.test(line)) {
        let at: List = list;
        while (at.items[at.items.length - 1]?.sub) at = at.items[at.items.length - 1].sub!;
        at.items[at.items.length - 1].text += ` ${line.trim()}`;
        continue;
      }
      flush();
    }
    para.push(line);
  }
  flush();
  return <div className="ck-prose">{out}</div>;
});

/** A table row, by its pipes: `| a | b |`, or `a | b` under a rule row. */
const isRow = (line: string) => /^\s*\|.*\|\s*$/.test(line);
/** A table's rule row, `| --- | :--: |`, with or without its outer pipes (or, mid-stream, its end). */
const isRule = (line: string) => /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(line);
/** A non-blank line with a pipe in it continues a table, as it does on GitHub. */
const inTable = (line: string) => line.trim() !== "" && /(?<!\\)\|/.test(line) && !/^\s*```/.test(line);

/** A row's cells: the outer pipes dropped, `\|` a pipe again. */
function cells(row: string): string[] {
  return row
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.replace(/\\\|/g, "|").trim());
}

/** A markdown table: the first row its header, the rule row its columns' alignment, each cell's markdown as inline(). Short rows pad, long ones trim, as on GitHub. */
function Table({ rows, ui }: { rows: string[]; ui: ClaudeUi }) {
  const head = cells(rows[0]);
  const ruled = rows.length > 1 && isRule(rows[1]);
  const align = ruled ? cells(rows[1]).map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : undefined)) : [];
  const body = rows
    .slice(ruled ? 2 : 1)
    .map(cells)
    .filter((r) => r.some(Boolean));
  const cell = (c: string | undefined, i: number, Tag: "th" | "td") => (
    <Tag key={i} style={align[i] ? { textAlign: align[i] } : undefined}>
      {inline(c ?? "", ui)}
    </Tag>
  );
  return (
    <div className="ck-tablewrap">
      <table className="ck-table">
        <thead>
          <tr>{head.map((c, i) => cell(c, i, "th"))}</tr>
        </thead>
        {body.length > 0 && (
          <tbody>
            {body.map((r, ri) => (
              <tr key={ri}>{head.map((_, i) => cell(r[i], i, "td"))}</tr>
            ))}
          </tbody>
        )}
      </table>
    </div>
  );
}
