import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import type { ChatAsk, ChatBlock, ChatCommand, ChatFile, ChatItem, ChatJob, ChatsState, ChatState, ClaudeMode, NewChatFile } from "../types.js";
import { chatWord, isScheduled, MODES, needsSignIn, runningJobs, toolLabel, whenWord } from "../words.js";
import { BlockRow, BlocksContext } from "./blocks.js";
import { CameraBox, CameraIcon, useHasCamera } from "./camera.js";
import { useClaude, useStore, useTransport, useUi, type ClaudeUi, type Mention, type Where } from "./context.js";
import { carriesFiles, Lightbox, PicsContext, prepare, Thumb, type Pending, type Pic } from "./images.js";
import { matchMentions, mentionAt, tagOf, tagWords } from "./mentions.js";
import { MenuButton } from "./menu.js";
import { picksIn, picsIn } from "./picks.js";
import { ChevronDown, FileIcon, HistoryIcon, SendIcon, SkillIcon, StopIcon, XIcon } from "./primitives.js";
import { PathButton, Prose } from "./prose.js";

// One chat: its conversation (what's said, each tool call, asks, blocks to
// answer), the reply being written, and the box to write in, with images and
// files pasted, dropped or picked, and photos from a camera on the computer.

/** A paperclip: the attach button. */
const ClipIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 12.5 12.2 21.3a5.5 5.5 0 0 1-7.8-7.8l9.2-9.2a3.5 3.5 0 0 1 5 5l-9.2 9.2a1.5 1.5 0 0 1-2.1-2.1L15.6 8" />
  </svg>
);

/** "1.2 MB", "340 KB". */
const sizeWord = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(n >= 10485760 ? 0 : 1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} bytes`);

/** The files on a message that was sent: chips that open them (through the app, as a path in a reply does). */
function FileChips({ files, ui }: { files: ChatFile[]; ui: ClaudeUi }) {
  return (
    <div className="ck-files" aria-label="Files sent">
      {files.map((f, i) =>
        ui.openPath || ui.openFolder ? (
          <PathButton key={i} text={f.name} file={f.path} ui={ui} />
        ) : (
          <span key={i} className="ck-path" title={f.path}>
            {f.name}
          </span>
        ),
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ rows */

function ToolRow({ item }: { item: Extract<ChatItem, { kind: "tool" }> }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`ck-tool is-${item.state}`}>
      <button type="button" className="ck-toolhead" aria-expanded={item.result ? open : undefined} disabled={!item.result} onClick={() => setOpen(!open)}>
        <span className="ck-tooldot" />
        <span className="ck-toolname">{toolLabel(item.name)}</span>
        {item.detail && <span className="ck-tooldetail">{item.detail}</span>}
      </button>
      {open && item.result && <pre className="ck-result">{item.result}</pre>}
      {item.images && <Thumbs pics={item.images} />}
    </div>
  );
}

type ToolItem = Extract<ChatItem, { kind: "tool" }>;

/** A string field off a row's detail (the input as JSON, cut at 300), unquoted; undefined when it isn't there or was cut. */
function jsonField(detail: string, key: string): string | undefined {
  const m = new RegExp(`"${key}":("(?:[^"\\\\]|\\\\.)*")`).exec(detail);
  try {
    const v: unknown = m ? JSON.parse(m[1]) : undefined;
    return typeof v === "string" && v.trim() ? v.trim() : undefined;
  } catch {
    return undefined;
  }
}

/** The skill a Skill call loads ("anthropic-skills:docx" is docx from that plugin) and its args: its input's `skill` and `args`, or once a `command` line ("/name args"). */
function skillOf(detail: string | undefined): { name: string; plugin?: string; args?: string } | undefined {
  const d = detail?.trim() ?? "";
  const json = d.startsWith("{");
  const words = json ? [] : d.split(/\s+/);
  const ref = (json ? jsonField(d, "skill") : words[0])?.replace(/^\//, "");
  if (!ref) return undefined;
  const at = ref.lastIndexOf(":");
  return { name: ref.slice(at + 1), plugin: at > 0 ? ref.slice(0, at) : undefined, args: (json ? jsonField(d, "args") : words.slice(1).join(" ")) || undefined };
}

/** A small card's mark at its end: a spinner while the call runs, the alert's ! when it failed, nothing once it's done. */
const CardState = ({ state }: { state: ToolItem["state"] }) =>
  state === "running" ? <span className="ck-tooldot" aria-label="Running" /> : state === "error" ? <span className="ck-chiprow__alert" aria-label="Failed">!</span> : null;

/** Claude loading a skill: a small card with the sparkle and its /name, its args under it. A click shows what came back, as any tool row does. */
function SkillRow({ item, skill }: { item: ToolItem; skill: NonNullable<ReturnType<typeof skillOf>> }) {
  const [open, setOpen] = useState(false);
  const full = `/${skill.plugin ? `${skill.plugin}:` : ""}${skill.name}`;
  return (
    <div className={`ck-tool ck-chiprow is-${item.state}`}>
      <button type="button" className="ck-chiprow__card" title={`Skill ${full}${skill.args ? ` ${skill.args}` : ""}`} aria-expanded={item.result ? open : undefined} disabled={!item.result} onClick={() => setOpen(!open)}>
        <span className="ck-chiprow__icon">
          <SkillIcon size={13} />
        </span>
        <span className="ck-chiprow__text">
          <span className="ck-chiprow__name">/{skill.name}</span>
          {skill.args && <span className="ck-chiprow__sub">{skill.args}</span>}
        </span>
        <CardState state={item.state} />
      </button>
      {open && item.result && <pre className="ck-result">{item.result}</pre>}
    </div>
  );
}

/** Claude reading a file: a small card with the file's name and its folder under it, the folder cut from the left so its nearest part shows. A click shows what Claude read. */
function ReadRow({ item, path }: { item: ToolItem; path: string }) {
  const ui = useUi();
  const [open, setOpen] = useState(false);
  const shown = ui.showPath(path);
  const cut = Math.max(shown.lastIndexOf("/"), shown.lastIndexOf("\\"));
  const name = shown.slice(cut + 1) || shown;
  const folder = cut > 0 ? shown.slice(0, cut) : "";
  return (
    <div className={`ck-tool ck-chiprow is-${item.state}`}>
      <button type="button" className="ck-chiprow__card" title={`Read ${shown}`} aria-expanded={item.result ? open : undefined} disabled={!item.result} onClick={() => setOpen(!open)}>
        <span className="ck-chiprow__icon">
          <FileIcon size={13} />
        </span>
        <span className="ck-chiprow__text">
          <span className="ck-chiprow__name">{name}</span>
          {folder && (
            <span className="ck-chiprow__sub ck-chiprow__path">
              <bdi>{folder}</bdi>
            </span>
          )}
        </span>
        <CardState state={item.state} />
      </button>
      {open && item.result && <pre className="ck-result">{item.result}</pre>}
      {item.images && <Thumbs pics={item.images} />}
    </div>
  );
}

/** A tool call's row: Skill and Read as small cards, any other as the usual line. */
function KitToolRow({ item }: { item: ToolItem }) {
  const skill = item.name === "Skill" ? skillOf(item.detail) : undefined;
  if (skill) return <SkillRow item={item} skill={skill} />;
  if (item.name === "Read" && item.detail && !item.detail.startsWith("{")) return <ReadRow item={item} path={item.detail} />;
  return <ToolRow item={item} />;
}

/** A row's images: the person's on their message, or what a tool handed back. */
const Thumbs = ({ pics }: { pics: NonNullable<Extract<ChatItem, { kind: "you" }>["images"]> }) => (
  <div className="ck-pics">
    {pics.map((p, i) => (
      <Thumb key={`${p.id}:${i}`} pic={{ ref: p.id, name: p.name }} />
    ))}
  </div>
);

/** The fields a row draws from. */
const DRAWN = ["kind", "id", "text", "name", "detail", "state", "result", "error", "at", "from"] as const;

/** Two rows that draw the same: a chat's change brings new copies of the rows it carries, so they're compared by what they show. */
function sameItem(a: ChatItem, b: ChatItem): boolean {
  if (a === b) return true;
  const x = a as Partial<Record<(typeof DRAWN)[number], unknown>> & { images?: { id: string }[]; files?: { path: string }[] };
  const y = b as typeof x;
  if (DRAWN.some((k) => x[k] !== y[k])) return false;
  const xb = (a as { block?: ChatBlock }).block;
  const yb = (b as { block?: ChatBlock }).block;
  if (xb !== yb && (!xb || !yb || xb.id !== yb.id || xb.state !== yb.state || xb.reason !== yb.reason || xb.answer?.said !== yb.answer?.said || xb.answer?.text !== yb.answer?.text)) return false;
  const xi = x.images ?? [];
  const yi = y.images ?? [];
  const xf = x.files ?? [];
  const yf = y.files ?? [];
  return xi.length === yi.length && xi.every((p, i) => p.id === yi[i].id) && xf.length === yf.length && xf.every((f, i) => f.path === yf[i].path);
}

/** A row of the conversation, drawn again only when what it shows changes. */
const Row = memo(
  function Row({ item }: { item: ChatItem }) {
    const ui = useUi();
    if (item.kind === "you" && (item.images || item.files || item.from))
      return (
        <div className="ck-mine">
          {item.images && <Thumbs pics={item.images} />}
          {item.files && <FileChips files={item.files} ui={ui} />}
          {item.text && <div className="ck-you">{item.text}</div>}
          {item.from && <div className="ck-from">{item.from}</div>}
        </div>
      );
    if (item.kind === "you")
      return (
        <div className="ck-you">
          <Tagged text={item.text} />
        </div>
      );
    if (item.kind === "claude") return <Prose text={item.text} />;
    if (item.kind === "tool" && item.block) return <BlockRow item={item as Extract<ChatItem, { kind: "tool" }> & { block: ChatBlock }} />;
    // A tool the app draws its own way (ui.toolRow), else the kit's row for it.
    if (item.kind === "tool") return ui.toolRow?.(item) ?? <KitToolRow item={item} />;
    return <p className={`ck-note${item.error ? " is-error" : ""}`}>{item.text}</p>;
  },
  (prev, next) => sameItem(prev.item, next.item),
);

function AskCard({ ask }: { ask: ChatAsk }) {
  const t = useTransport();
  const ui = useUi();
  const Button = ui.c.Button;
  const answer = (d: "allow" | "always" | "deny") => void t.answer(ask.id, d).catch((e) => ui.toast(ui.errorText(e)));
  return (
    <div className="ck-ask" role="group" aria-label={ask.title}>
      <span className="ck-callout">{ask.title}</span>
      {ask.sub && <span className="ck-caption ck-ink2">{ask.sub}</span>}
      {ask.detail && <pre className="ck-result">{ask.detail}</pre>}
      <div className="ck-row ck-wrap ck-gap">
        <Button variant="primary" size="sm" onClick={() => answer("allow")}>
          Allow
        </Button>
        {ask.canAlways && (
          <button type="button" className="ck-chip" onClick={() => answer("always")}>
            Always allow
          </button>
        )}
        <button type="button" className="ck-chip" onClick={() => answer("deny")}>
          Deny
        </button>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------- chats */

// The chat whose name is being typed (a chip's double-click, ⋯ › Rename chat): its chip, or a chat page's heading, is the field.
let renaming: string | undefined;
const renamingSubs = new Set<() => void>();

/** Starts typing a chat's name in place of it (or stops, with none). */
export function renameChat(id?: string) {
  renaming = id;
  renamingSubs.forEach((f) => f());
}

/** The chat whose name is being typed, if any. */
export const useRenaming = () =>
  useSyncExternalStore(
    (cb) => (renamingSubs.add(cb), () => void renamingSubs.delete(cb)),
    () => renaming,
  );

/** A chat's name being typed in place of it: Enter or leaving the field keeps it, Escape doesn't; a blank name names it for its first message again. */
export function NameField({ chat, className }: { chat: ChatState; className?: string }) {
  const t = useTransport();
  const ui = useUi();
  const ended = useRef(false);
  const finish = (value: string | null) => {
    if (ended.current) return;
    ended.current = true;
    if (value !== null && value.trim() !== chat.title) void t.configure(chat.id, { title: value.trim() }).catch((e) => ui.toast(ui.errorText(e)));
    renameChat(undefined);
  };
  return (
    <input
      className={["ck-name", className].filter(Boolean).join(" ")}
      aria-label="Chat name"
      defaultValue={chat.title}
      autoFocus
      spellCheck={false}
      maxLength={60}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => finish(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          finish(null);
        }
      }}
    />
  );
}

/** A chip per chat: a click shows it, its × or a middle click closes it. A dot says it's working, or waiting for an answer. */
export function ChatStrip({ list }: { list: ChatsState }) {
  const t = useTransport();
  const strip = useRef<HTMLDivElement>(null);
  const named = useRenaming();
  // A block, not an expression: newer Chromes answer scrollIntoView with a promise, and React would call it as the effect's cleanup.
  useEffect(() => {
    strip.current?.querySelector(".is-on")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [list.current, list.chats.length]);
  return (
    <div ref={strip} className="ck-chats" role="tablist" aria-label="Chats" onWheel={(e) => (e.currentTarget.scrollLeft += e.deltaY)}>
      {list.chats.map((c) => {
        const on = c.id === list.current;
        const dot = c.asks.length || c.status === "error" ? "alert" : c.status === "working" || runningJobs(c) ? "working" : undefined;
        if (c.id === named)
          return (
            <div key={c.id} className={`ck-chat is-naming${on ? " is-on" : ""}`}>
              <NameField chat={c} />
            </div>
          );
        return (
          <div key={c.id} className={`ck-chat${on ? " is-on" : ""}`}>
            <button
              type="button"
              role="tab"
              aria-selected={on}
              className="ck-chatbtn"
              title={`${c.title} · ${chatWord(c).label} · Double-click to rename`}
              onClick={() => !on && void t.select(c.id)}
              onDoubleClick={() => renameChat(c.id)}
              onAuxClick={(e) => e.button === 1 && void t.close(c.id)}
            >
              {dot && <span className={`ck-chatdot is-${dot}`} />}
              <span className="ck-chattitle">{c.title}</span>
            </button>
            <button type="button" className="ck-chatx" aria-label={`Close ${c.title}`} onClick={() => void t.close(c.id)}>
              <XIcon size={11} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

// What was being typed in each chat, and the images and files waiting to go with it, survive closing the panel and switching chats.
const drafts = new Map<string, string>();
const waiting = new Map<string, Pending[]>();
const waitingFiles = new Map<string, PendingFile[]>();
/** Images on one message, at most; the API takes more, but each then has to be smaller. */
const MAX_PICS = 10;
/** Files on one message, at most. */
const MAX_FILES = 20;
/** A file without a path on this machine (a browser's drop) is uploaded; over this it's turned away. */
const MAX_UPLOAD = 50 * 1024 * 1024;

/** A file waiting to go with the message: by its path on this machine when the transport can say it, else the file itself, to upload. */
interface PendingFile {
  key: string;
  name: string;
  size: number;
  path?: string;
  file?: File;
}

/** A closed chat's draft and waiting images and files go with it. */
export function forgetClosed(open: string[]) {
  const keep = new Set(open);
  for (const id of drafts.keys()) if (!keep.has(id)) drafts.delete(id);
  for (const [id, pics] of waiting)
    if (!keep.has(id)) {
      pics.forEach((p) => URL.revokeObjectURL(p.url));
      waiting.delete(id);
    }
  for (const id of waitingFiles.keys()) if (!keep.has(id)) waitingFiles.delete(id);
}

/** A file's bytes as base64, to upload. */
const toBase64 = async (f: File) => {
  const bytes = new Uint8Array(await f.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

/** A job's kind in a word. */
const JOB_KINDS: Record<string, string> = { local_bash: "Command", local_agent: "Agent", remote_agent: "Cloud agent", local_workflow: "Workflow", monitor: "Monitor", mcp_task: "Tool", in_process_teammate: "Teammate" };
const jobKind = (j: ChatJob) => (isScheduled(j) ? (j.recurring ? "Recurring" : "Wakeup") : j.agent === "main-session" ? "Session" : (JOB_KINDS[j.kind] ?? "Job"));

/** A calendar: a scheduled job's mark, in place of the running dot. */
const CalendarIcon = () => (
  <svg className="ck-job__cal" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
    <path d="M3.5 10h17M8 3v4M16 3v4" />
  </svg>
);

/** "12s", "3m 05s", "1h 02m". */
function elapsed(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

const JOB_ENDED = { completed: "Done", failed: "Failed", stopped: "Stopped" } as const;

/**
 * The background jobs a chat is waiting on (a command, an agent or a workflow Claude started and carried on past),
 * just above the box: a row each with how long it's been going and what it's on, and how it went for a moment
 * after it ends. Claude picks the work back up by itself when one does.
 */
function JobsBar({ jobs, chat }: { jobs: ChatJob[]; chat: ChatState }) {
  const ui = useUi();
  const [now, setNow] = useState(() => Date.now());
  const [all, setAll] = useState(false);
  const running = jobs.filter((j) => !j.ended && !isScheduled(j)).length;
  const scheduled = jobs.filter(isScheduled).length;
  // Running ones first, then what's scheduled, soonest first.
  jobs = [...jobs.filter((j) => !isScheduled(j)), ...jobs.filter(isScheduled).sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity))];
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running > 0]);
  const shown = all || jobs.length <= 3 ? jobs : jobs.slice(0, 2);
  return (
    <div className="ck-jobs" role="status" aria-label="Background jobs">
      <div className="ck-jobs__head">
        <span className="ck-jobs__title">
          {running
            ? `Waiting on ${running === 1 ? "a background job" : `${running} background jobs`}`
            : scheduled === jobs.length
              ? `Scheduled${scheduled > 1 ? ` (${scheduled})` : ""}`
              : jobs.length - scheduled === 1
                ? "Background job ended"
                : "Background jobs ended"}
        </span>
        {jobs.length > 3 && (
          <button type="button" className="ck-jobs__more" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Fewer" : `All ${jobs.length}`}
          </button>
        )}
      </div>
      {shown.map((j) => {
        const icons = ui.jobIcons?.(j, chat);
        const sched = isScheduled(j);
        return (
        <div key={j.id} className={`ck-job${j.ended ? ` is-${j.ended}` : ""}${sched ? " is-scheduled" : ""}`}>
          {sched ? <CalendarIcon /> : <span className="ck-job__dot" aria-hidden="true" />}
          <span className="ck-job__kind">{jobKind(j)}</span>
          <span className="ck-job__title" title={j.title}>
            {icons ? <span className="ck-job__icons">{icons}</span> : null}
            {j.title}
          </span>
          <span className="ck-job__time" title={sched ? (j.schedule ? `${j.recurring ? "Runs on" : "Runs at"} ${j.schedule}` : undefined) : undefined}>
            {sched ? (j.at !== undefined ? `${j.recurring ? "Next " : ""}${whenWord(j.at, now)}` : "Scheduled") : j.ended ? JOB_ENDED[j.ended] : elapsed(now - j.since)}
          </span>
          {j.line && (
            <span className="ck-job__line" title={j.line}>
              {j.line}
            </span>
          )}
        </div>
        );
      })}
    </div>
  );
}

/** Each chat's slash commands as its session last listed them, so the / menu opens with them while it asks again. */
const commandLists = new Map<string, ChatCommand[]>();

/**
 * The commands for what's typed after the slash: a name it starts, then an alias it starts, then one with a word it starts, then
 * one it's in, then one whose description has it; shorter names first. Nothing typed: the person's own (skills,
 * plugins) before Claude Code's, each by name.
 */
function matchCommands(all: ChatCommand[], typed: string): ChatCommand[] {
  const q = typed.toLowerCase();
  if (!q) return [...all].sort((a, b) => Number(Boolean(a.builtin)) - Number(Boolean(b.builtin)) || a.name.localeCompare(b.name));
  const rank = (c: ChatCommand) => {
    const name = c.name.toLowerCase();
    const names = [name, ...(c.aliases ?? []).map((n) => n.toLowerCase())];
    if (name.startsWith(q)) return 0;
    if (names.some((n) => n.startsWith(q))) return 1;
    if (names.some((n) => n.split(/[:\-_]/).some((w) => w.startsWith(q)))) return 2;
    if (names.some((n) => n.includes(q))) return 3;
    return c.description.toLowerCase().includes(q) ? 4 : -1;
  };
  return all
    .map((c) => ({ c, r: rank(c) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.c.name.length - b.c.name.length || a.c.name.localeCompare(b.c.name))
    .map((x) => x.c);
}

/** The / menu above the box: the chat's slash commands for what's typed; a click (or Tab, Enter) puts one in the box. */
function SlashMenu({ list, at, loading, onPick, onAt }: { list: ChatCommand[]; at: number; loading: boolean; onPick: (c: ChatCommand) => void; onAt: (i: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector(".is-at")?.scrollIntoView({ block: "nearest" });
  }, [at, list]);
  return (
    <div ref={box} id="ck-slash" className="ck-slash" role="listbox" aria-label="Slash commands">
      {list.map((c, i) => (
        <button
          key={c.name}
          id={`ck-slash-${i}`}
          type="button"
          role="option"
          aria-selected={i === at}
          className={`ck-slash__row${i === at ? " is-at" : ""}`}
          // The box keeps the focus, so typing goes on.
          onMouseDown={(e) => e.preventDefault()}
          onMouseMove={() => i !== at && onAt(i)}
          onClick={() => onPick(c)}
        >
          <span className="ck-slash__name">
            /{c.name}
            {c.hint && <span className="ck-slash__hint"> {c.hint}</span>}
          </span>
          {c.description && <span className="ck-slash__desc">{c.description}</span>}
        </button>
      ))}
      {!list.length && <p className="ck-slash__none">{loading ? "Loading commands…" : "No command like that"}</p>}
    </div>
  );
}

/** The @ menu above the box: what the app offers to tag for what's typed after the @; a click (or Tab, Enter) puts it in the box. */
function MentionMenu({ list, at, onPick, onAt }: { list: Mention[]; at: number; onPick: (m: Mention) => void; onAt: (i: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector(".is-at")?.scrollIntoView({ block: "nearest" });
  }, [at, list]);
  return (
    <div ref={box} id="ck-mention" className="ck-slash" role="listbox" aria-label="Tag">
      {list.map((m, i) => (
        <button
          key={m.id}
          id={`ck-mention-${i}`}
          type="button"
          role="option"
          aria-selected={i === at}
          className={`ck-slash__row ck-mention${i === at ? " is-at" : ""}`}
          // The box keeps the focus, so typing goes on.
          onMouseDown={(e) => e.preventDefault()}
          onMouseMove={() => i !== at && onAt(i)}
          onClick={() => onPick(m)}
        >
          {m.icon && <span className="ck-mention__icon">{m.icon}</span>}
          <span className="ck-mention__text">
            <span className="ck-mention__name">{m.name}</span>
            {m.sub && <span className="ck-slash__desc">{m.sub}</span>}
          </span>
          {m.kind && <span className="ck-mention__kind">{m.kind}</span>}
        </button>
      ))}
    </div>
  );
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A sent message's words, each @name (or @id, @tag) the app offers to tag (ui.mentions) standing out as a tag. */
function Tagged({ text }: { text: string }) {
  const ui = useUi();
  const parts = useMemo(() => {
    const words = text.includes("@") && ui.mentions ? tagWords(ui.mentions()) : [];
    if (!words.length) return [text];
    // Longest first, so "@Gourmet Guru" is one tag and not "Gourmet" with words after it.
    const re = new RegExp(`(^|[\\s(])@(${[...new Set(words)].sort((a, b) => b.length - a.length).map(escapeRe).join("|")})(?![\\p{L}\\p{N}_-])`, "giu");
    const out: ReactNode[] = [];
    let last = 0;
    for (const m of text.matchAll(re)) {
      const at = m.index + m[1].length;
      out.push(text.slice(last, at), <span key={at} className="ck-tag">@{m[2]}</span>);
      last = at + 1 + m[2].length;
    }
    out.push(text.slice(last));
    return out;
  }, [text, ui]);
  return <>{parts}</>;
}

/** How often a chat on screen says so (the host lets the session of one unseen for 5 minutes go). */
const SEEN_EVERY_MS = 60_000;

/**
 * The reply being written and the line saying what the turn is doing. Only
 * this redraws as a reply streams in; the conversation above it doesn't.
 */
/** What a running tool is doing, in plain words, for a conversational chat. */
function plainly(tool: string, detail?: string): string {
  if (/^mcp__/.test(tool)) return "Updating things in the app";
  if (/^(Read|Glob|Grep|LS|NotebookRead)$/.test(tool)) return "Looking through the app";
  if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(tool)) return "Making the change";
  if (/^(Bash|PowerShell)$/.test(tool)) return /\b(test|typecheck|tsc|build|check)\b/.test(detail ?? "") ? "Checking it works" : "Running something";
  if (/^Web(Fetch|Search)$/.test(tool)) return "Looking it up";
  if (tool === "TodoWrite") return "Planning it out";
  return "Working on it";
}

function Live({ chat, log, pinned }: { chat: ChatState; log: RefObject<HTMLDivElement | null>; pinned: RefObject<boolean> }) {
  const stream = useClaude((s) => s.streams[chat.id] ?? "");
  const quiet = useClaude((s) => s.chats?.verbosity === "conversational");
  useLayoutEffect(() => {
    const el = log.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [stream]);
  const last = chat.items.at(-1);
  // Waiting on the person (an ask, a block) isn't thinking.
  const working = (chat.status === "working" || chat.status === "starting") && !chat.blocks?.length;
  return (
    <>
      {stream && (
        <div className="is-streaming">
          <Prose text={stream} />
        </div>
      )}
      {working && !stream && !chat.asks.length && quiet && <p className="ck-thinking">{chat.status === "starting" ? "Starting…" : last?.kind === "tool" && last.state === "running" ? `${plainly(last.name, last.detail)}…` : `${chat.activity ?? "Thinking"}…`}</p>}
      {working && !stream && !chat.asks.length && !quiet && !(last?.kind === "tool" && last.state === "running") && <p className="ck-thinking">{chat.status === "starting" ? "Starting Claude Code…" : `${chat.activity ?? "Thinking"}…`}</p>}
    </>
  );
}

/**
 * One chat's conversation and its box, in the panel (`where` "panel", where Esc hides it through `onHide`) or in
 * a page or tab of its own.
 */
export function ChatView({ chat, where = "panel", onHide }: { chat: ChatState; where?: Where; onHide?: () => void }) {
  const t = useTransport();
  const ui = useUi();
  const store = useStore();
  // What the host lets chats do (ChatLimits): only its modes are offered, and Past chats only when it lists them.
  const limits = useClaude((s) => s.chats?.limits);
  const intro = useClaude((s) => s.chats?.intro);
  const modes = MODES.filter((m) => !limits?.modes || limits.modes.includes(m.value));
  // A conversational chat (the host's verbosity) shows what's said and errors, not every tool row.
  const verbosity = useClaude((s) => s.chats?.verbosity);
  const { Button, SegmentedControl, Tooltip } = ui.c;
  const [text, setText] = useState(drafts.get(chat.id) ?? "");
  const [pics, setPics] = useState<Pending[]>(waiting.get(chat.id) ?? []);
  const [files, setFiles] = useState<PendingFile[]>(waitingFiles.get(chat.id) ?? []);
  const [dropping, setDropping] = useState(false);
  // A camera plugged in (not on a phone, whose file picker has its own): the composer offers Take a photo.
  const hasCamera = useHasCamera(ui.phone);
  const [camera, setCamera] = useState(false);
  // The lightbox: on the chat's images, or on a carousel's set, with its Pick (`onPick`; `toggle`, a block's several to pick).
  const [box, setBox] = useState<{ pics: Pic[]; at: number; onPick?: (i: number) => void; picked?: readonly number[]; toggle?: boolean }>();
  const [signing, setSigning] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const pinned = useRef(true);
  const warmed = useRef(false);
  // The / menu: open while the box holds only a slash and a name, until Escape (or a pick) closes it.
  const [commands, setCommands] = useState<ChatCommand[] | undefined>(commandLists.get(chat.id));
  const [loadingCommands, setLoadingCommands] = useState(false);
  const [slashOff, setSlashOff] = useState(false);
  const [slashAt, setSlashAt] = useState(0);
  const typed = t.commands && !slashOff ? /^\/(\S*)$/.exec(text)?.[1] : undefined;
  const slashing = typed !== undefined;
  const matches = useMemo(() => (typed !== undefined ? matchCommands(commands ?? [], typed) : []), [slashing, commands, typed]);
  // The @ menu: what the app offers to tag (ui.mentions) for the @ being typed before the caret, until Escape closes it
  // for that @ (`tagOff`, where it starts) or a pick finishes the tag.
  const [caret, setCaret] = useState(0);
  const [tagOff, setTagOff] = useState<number>();
  const [tagAt, setTagAt] = useState(0);
  const tagging = ui.mentions && !slashing ? mentionAt(text, caret) : undefined;
  const offered = useMemo(() => (tagging && tagging.start !== tagOff ? matchMentions(ui.mentions?.() ?? [], tagging.query) : []), [tagging?.start, tagging?.query, tagOff, ui]);
  const tagOpen = offered.length > 0;

  const { items, asks, mode } = chat;
  const working = chat.status === "working" || chat.status === "starting";
  const ready = Boolean(text.trim() || pics.length || files.length);
  const toastError = (e: unknown) => ui.toast(ui.errorText(e));

  useEffect(() => {
    if (text) drafts.set(chat.id, text);
    else drafts.delete(chat.id);
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
  }, [text]);

  useEffect(() => {
    if (pics.length) waiting.set(chat.id, pics);
    else waiting.delete(chat.id);
  }, [pics]);
  useEffect(() => {
    if (files.length) waitingFiles.set(chat.id, files);
    else waitingFiles.delete(chat.id);
  }, [files]);

  // The menu opening asks the chat's session for its commands (starting it if it isn't up); the last list shows meanwhile.
  useEffect(() => {
    if (!slashing || !t.commands) return;
    let live = true;
    setLoadingCommands(true);
    t.commands(chat.id).then(
      (list) => {
        commandLists.set(chat.id, list);
        if (live) setCommands(list);
      },
      () => undefined,
    ).finally(() => live && setLoadingCommands(false));
    return () => void (live = false);
  }, [slashing, chat.id]);
  useEffect(() => setSlashAt(0), [typed]);

  /** A command from the menu into the box, with a space for what goes after it. */
  const pickCommand = (c: ChatCommand) => {
    setText(`/${c.name} `);
    input.current?.focus({ preventScroll: true });
  };

  useEffect(() => setTagAt(0), [tagging?.query]);

  /** A tag from the @ menu in place of the @ and what was typed after it, then a space and the caret after that. */
  const pickMention = (m: Mention) => {
    if (!tagging) return;
    const before = `${text.slice(0, tagging.start)}@${tagOf(m)} `;
    const after = text.slice(caret).replace(/^ /, "");
    setText(before + after);
    setCaret(before.length);
    requestAnimationFrame(() => {
      input.current?.focus({ preventScroll: true });
      input.current?.setSelectionRange(before.length, before.length);
    });
  };

  // A session let go as idle starts again as the next message is typed.
  useEffect(() => void (chat.status === "off" && (warmed.current = false)), [chat.status]);

  // Not on a phone: there focus would raise the keyboard.
  useEffect(() => void (!ui.phone && input.current?.focus({ preventScroll: true })), []);

  // On screen: the host reads the conversation in if it hasn't, and keeps a running session from being let go as
  // unseen. Said as it comes into view (the window shown, a tab back) and once a minute after.
  useEffect(() => {
    const el = log.current;
    let shown = false;
    const check = () => {
      // checkVisibility is newer than some phones' browsers; without it, the page being in view has to do.
      const now = document.visibilityState === "visible" && el?.checkVisibility?.() !== false;
      if (now && !shown) void t.seen(chat.id).catch(() => undefined);
      shown = now;
    };
    check();
    const beat = setInterval(() => ((shown = false), check()), SEEN_EVERY_MS);
    const ro = new ResizeObserver(check);
    if (el) ro.observe(el);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(beat);
      ro.disconnect();
      document.removeEventListener("visibilitychange", check);
    };
  }, [chat.id]);

  // Stay at the bottom as the conversation grows, unless scrolled up to read (Live does the same as a reply streams).
  const last = items.at(-1);
  useLayoutEffect(() => {
    const el = log.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [items.length, last, asks.length]);
  // The log appearing (a tab coming into view after being hidden at no size) or shrinking (a phone's keyboard
  // rising, the panel narrowing) keeps the bottom in view too.
  useEffect(() => {
    const el = log.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (pinned.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Every image in the conversation, in order: the lightbox steps through them.
  const shown = useMemo(
    () =>
      items.flatMap((it): Pic[] =>
        it.kind === "claude" ? picsIn(it.text) : (it.kind === "you" || it.kind === "tool") && it.images ? it.images.map((p) => ({ ref: p.id, name: p.name })) : [],
      ),
    [items],
  );
  // A carousel is to look at: a pick that matters is a pick block (await_feedback), which Claude waits on. The picks
  // an older chat sent from its carousels ("Picked …" messages) still show checked.
  const picks = useMemo(() => picksIn(items), [items]);
  const pictures = useMemo(
    () => ({
      folder: chat.folder,
      open: (p: Pic) => {
        const at = shown.findIndex((x) => x.ref === p.ref);
        setBox(at < 0 ? { pics: [p], at: 0 } : { pics: shown, at });
      },
      openSet: (set: Pic[], at: number, o?: { onPick?: (i: number) => void; picked?: readonly number[]; toggle?: boolean }) => setBox({ pics: set, at, ...o }),
      picks,
    }),
    [shown, chat.folder, chat.id, picks],
  );

  // The blocks waiting in this chat, and how they're answered (the host checks the answer; the row follows its change).
  const waitingBlocks = chat.blocks;
  const blocks = useMemo(
    () => ({ chat: chat.id, waiting: new Set((waitingBlocks ?? []).map((b) => b.id)), answer: t.reply ? (id: string, a: Parameters<NonNullable<typeof t.reply>>[1]) => ((pinned.current = true), t.reply!(id, a).then(() => undefined)) : undefined }),
    [chat.id, waitingBlocks, t],
  );

  /** Pasted, dropped or picked: images join the message as pictures, any other file as a file (by its path here, or uploaded). */
  const attach = async (dropped: File[]) => {
    const images = dropped.filter((f) => f.type.startsWith("image/"));
    const others = dropped.filter((f) => !f.type.startsWith("image/"));
    const room = MAX_PICS - pics.length;
    if (images.length > room) ui.toast(`Up to ${MAX_PICS} images on one message.`);
    for (const f of images.slice(0, Math.max(0, room))) {
      try {
        const p = await prepare(f);
        setPics((all) => [...all, p]);
      } catch (e) {
        toastError(e);
      }
    }
    const roomF = MAX_FILES - files.length;
    if (others.length > roomF) ui.toast(`Up to ${MAX_FILES} files on one message.`);
    for (const f of others.slice(0, Math.max(0, roomF))) {
      const path = t.pathFor?.(f) || undefined;
      if (!path && f.size > MAX_UPLOAD) {
        ui.toast(`${f.name} is ${sizeWord(f.size)}; up to ${sizeWord(MAX_UPLOAD)} can be uploaded here.`);
        continue;
      }
      const key = `${f.name}-${f.size}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setFiles((all) => [...all, { key, name: f.name, size: f.size, path, file: path ? undefined : f }]);
    }
    input.current?.focus({ preventScroll: true });
  };

  const unattach = (key: string) =>
    setPics((all) => {
      const p = all.find((x) => x.key === key);
      if (p) URL.revokeObjectURL(p.url);
      return all.filter((x) => x.key !== key);
    });
  const unattachFile = (key: string) => setFiles((all) => all.filter((x) => x.key !== key));

  const send = async () => {
    if (!ready) return;
    pinned.current = true;
    const sending = { text, pics, files };
    setText("");
    setPics([]);
    setFiles([]);
    const images = sending.pics.map(({ data, type, name }) => ({ data, type, name }));
    try {
      const sent: NewChatFile[] = await Promise.all(sending.files.map(async (f) => (f.path ? { path: f.path, name: f.name } : { data: await toBase64(f.file as File), name: f.name, type: f.file?.type })));
      await t.send(sending.text, chat.id, images.length ? images : undefined, sent.length ? sent : undefined);
      sending.pics.forEach((p) => URL.revokeObjectURL(p.url));
    } catch (e) {
      // Nothing went: what was written and attached comes back.
      toastError(e);
      setText((x) => x || sending.text);
      setPics((all) => [...sending.pics, ...all]);
      setFiles((all) => [...sending.files, ...all]);
    }
  };

  /** Claude Code isn't signed in: the app's Sign in, from here. Once it's in, the chat starts again by itself (or with Start again). */
  const signIn = () => {
    if (!ui.signIn) return;
    setSigning(true);
    ui.signIn()
      .then(() => ui.toast("Claude Code signed in"), toastError)
      .finally(() => setSigning(false));
  };

  const hint = MODES.find((m) => m.value === mode)?.hint;
  const setMode = (m: ClaudeMode) => (ui.setMode ? ui.setMode(chat, m, where) : void t.configure(chat.id, { mode: m }).catch(toastError));
  const signedOut = needsSignIn(chat.error);
  const slashOpen = slashing && (matches.length > 0 || loadingCommands || commands !== undefined);

  const attachButtons = (
    <>
      <Tooltip label="Attach images or files" sub="Or paste or drop them here">
        <button type="button" className="ck-iconbtn" aria-label="Attach images or files" onClick={() => picker.current?.click()}>
          <ClipIcon />
        </button>
      </Tooltip>
      {hasCamera && (
        <Tooltip label="Take a photo" sub="With the camera on this computer">
          <button type="button" className="ck-iconbtn" aria-label="Take a photo" aria-pressed={camera} onClick={() => setCamera(true)}>
            <CameraIcon />
          </button>
        </Tooltip>
      )}
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          void attach([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
    </>
  );
  // On a phone the composer is one box: the words, and under them Attach, the mode as one chip (its menu the choice,
  // each mode with what it does, since five words across leave no room) and a round Send. Send and Stop are pressed
  // without taking the focus, so the keyboard stays up for the next message.
  const sendRow = ui.phone ? (
    <div className="ck-row ck-send">
      {attachButtons}
      <MenuButton
        className="ck-chip ck-mode"
        label={`How Claude asks: ${MODES.find((m) => m.value === mode)?.label ?? mode}`}
        above
        items={() =>
          modes.map((m) => ({
            id: m.value,
            label: (
              <span className="ck-modeopt">
                <span>{m.label}</span>
                <small>{m.hint}</small>
              </span>
            ),
            checked: m.value === mode,
          }))
        }
        onSelect={(item) => item.id && setMode(item.id as ClaudeMode)}
      >
        {MODES.find((m) => m.value === mode)?.label ?? mode}
        <ChevronDown />
      </MenuButton>
      <span className="ck-grow" />
      {working && !ready ? (
        <button type="button" className="ck-sendbtn is-stop" aria-label="Stop" onPointerDown={(e) => e.preventDefault()} onClick={() => void t.stop(chat.id)}>
          <StopIcon />
        </button>
      ) : (
        <button type="button" className="ck-sendbtn" aria-label="Send" disabled={!ready} onPointerDown={(e) => e.preventDefault()} onClick={send}>
          <SendIcon />
        </button>
      )}
    </div>
  ) : (
    <div className="ck-row ck-send">
      <SegmentedControl label="How Claude asks" value={mode} onChange={(v) => setMode(v as ClaudeMode)} options={modes.map((m) => ({ value: m.value, label: m.label }))} />
      <span className="ck-grow" />
      {attachButtons}
      {working && !ready ? (
        <Button variant="glass" size="sm" onClick={() => void t.stop(chat.id)}>
          Stop
        </Button>
      ) : (
        <Button variant="primary" size="sm" disabled={!ready} onClick={send}>
          Send
        </Button>
      )}
    </div>
  );

  return (
    <div
      className="ck-view"
      onDragEnter={(e) => carriesFiles(e) && (e.preventDefault(), setDropping(true))}
      onDragOver={(e) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDropping(false)}
      onDrop={(e) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        setDropping(false);
        void attach([...e.dataTransfer.files]);
      }}
    >
      {/* The conversation, and beside it at the right edge the app's rail (ui.rail), when it has one. */}
      <div className="ck-body">
        <PicsContext.Provider value={pictures}>
          <BlocksContext.Provider value={blocks}>
            <div
              ref={log}
              className="ck-log"
              onScroll={(e) => {
                const el = e.currentTarget;
                pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
              }}
            >
              {!items.length && chat.status !== "working" && (
                <div className="ck-empty">
                  <p className="ck-headline">{chat.about ? `Ask about ${chat.about}.` : (ui.headline ?? "Ask anything, or ask for code.")}</p>
                  <p className="ck-callout ck-ink3">
                    {intro ?? `Claude Code in ${ui.showPath(chat.folder)}, with your skills, CLAUDE.md files and MCP servers.`}{ui.emptyNote ? ` ${ui.emptyNote}` : ""}
                  </p>
                  {!chat.about && where === "panel" && limits?.past !== false && (
                    <button type="button" className="ck-chip ck-pastopen" onClick={() => store.setPast(true)}>
                      <HistoryIcon size={13} />
                      Pick up a past chat
                    </button>
                  )}
                </div>
              )}
              {(verbosity === "conversational" ? items.filter((it) => it.kind === "you" || it.kind === "claude" || (it.kind === "tool" && it.block) || (it.kind === "note" && it.error)) : items).map((it) => (
                <Row key={it.id} item={it} />
              ))}
              <Live chat={chat} log={log} pinned={pinned} />
              {asks.map((a) => (
                <AskCard key={a.id} ask={a} />
              ))}
              {chat.status === "error" && (
                <div className="ck-ask">
                  <span className="ck-callout">{signedOut ? "Claude Code isn't signed in" : "Claude Code stopped"}</span>
                  {chat.error && <span className="ck-caption ck-ink2">{chat.error}</span>}
                  {signedOut && (
                    <span className="ck-caption ck-ink3">
                      {ui.phone ? "Sign Claude Code in on the computer it runs on." : ui.signIn ? "Sign in here, or type /login." : "Sign Claude Code in: run claude in a terminal and /login."} This chat carries on once it's in.
                    </span>
                  )}
                  <div className="ck-row ck-gap">
                    {!ui.phone && signedOut && ui.signIn && (
                      <Button variant="primary" size="sm" disabled={signing} onClick={signIn}>
                        {signing ? "Finishing in your browser…" : "Sign in"}
                      </Button>
                    )}
                    <button type="button" className="ck-chip" onClick={() => void t.start(chat.id).catch(toastError)}>
                      Start again
                    </button>
                  </div>
                </div>
              )}
            </div>
          </BlocksContext.Provider>
        </PicsContext.Provider>
        {ui.rail?.(chat, where)}
      </div>

      <footer className={ui.phone ? "ck-foot is-phone" : "ck-foot"}>
        {chat.jobs && chat.jobs.length > 0 && <JobsBar jobs={chat.jobs} chat={chat} />}
        {(pics.length > 0 || files.length > 0) && (
          <div className="ck-tray" aria-label="Images and files to send">
            {pics.map((p) => (
              <span key={p.key} className="ck-pending" title={p.name}>
                <img src={p.url} alt={p.name} />
                <button type="button" className="ck-unpend" aria-label={`Remove ${p.name}`} onClick={() => unattach(p.key)}>
                  <XIcon size={10} />
                </button>
              </span>
            ))}
            {files.map((f) => (
              <span key={f.key} className="ck-pendfile" title={f.path ?? `${f.name} (uploaded when sent)`}>
                <ClipIcon size={13} />
                <span className="ck-fname">{f.name}</span>
                <span className="ck-fsize">{sizeWord(f.size)}</span>
                <button type="button" className="ck-unpend" aria-label={`Remove ${f.name}`} onClick={() => unattachFile(f.key)}>
                  <XIcon size={10} />
                </button>
              </span>
            ))}
          </div>
        )}
        {slashOpen && <SlashMenu list={matches} at={slashAt} loading={loadingCommands} onPick={pickCommand} onAt={setSlashAt} />}
        {tagOpen && <MentionMenu list={offered} at={tagAt} onPick={pickMention} onAt={setTagAt} />}
        <div className={`ck-inputbox${text || pics.length || files.length ? " has-draft" : ""}`}>
        <textarea
          ref={input}
          className="ck-input"
          rows={1}
          role={t.commands || ui.mentions ? "combobox" : undefined}
          aria-expanded={t.commands || ui.mentions ? slashOpen || tagOpen : undefined}
          aria-controls={slashOpen ? "ck-slash" : tagOpen ? "ck-mention" : undefined}
          aria-activedescendant={slashOpen && matches.length ? `ck-slash-${slashAt}` : tagOpen ? `ck-mention-${tagAt}` : undefined}
          placeholder={chat.blocks?.length ? "Answer above, or type your answer…" : chat.about ? `Ask about ${chat.about}…` : (ui.placeholder ?? "Ask, or ask for code…")}
          aria-label="Message Claude"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setCaret(e.target.selectionStart);
            // Out of the @ Escape closed, the close is forgotten: the next @ opens the menu again.
            if (tagOff !== undefined && mentionAt(e.target.value, e.target.selectionStart)?.start !== tagOff) setTagOff(undefined);
            // Out of a command's name (or the slash gone), Escape's close is forgotten: the next slash opens the menu again.
            if (slashOff && !/^\/\S*$/.test(e.target.value)) setSlashOff(false);
            // Typing to a chat whose session isn't up starts it, so it's warm (or nearly) by the time it's sent.
            if (!warmed.current && chat.status === "off" && e.target.value.trim()) {
              warmed.current = true;
              void t.start(chat.id).catch(() => undefined);
            }
          }}
          // The caret moved (keys, a click): the @ menu follows the @ it's after, if any.
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onPaste={(e) => {
            // A copied image or file attaches; text that came with it (a spreadsheet's cells) pastes as text instead.
            const pasted = [...e.clipboardData.files];
            if (!pasted.length || e.clipboardData.getData("text/plain").trim()) return;
            e.preventDefault();
            void attach(pasted);
          }}
          // A phone's keyboard has no Shift+Enter, so there Enter is a new line and Send sends.
          enterKeyHint={ui.phone ? "enter" : "send"}
          onKeyDown={(e) => {
            if (tagOpen && tagging && !e.nativeEvent.isComposing) {
              const n = offered.length;
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                return setTagAt((i) => (i + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
              }
              // Tab, or Enter on a desktop: the tag into the box, and the message goes on after it.
              if ((e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && !ui.phone)) && !e.ctrlKey && !e.altKey && !e.metaKey) {
                e.preventDefault();
                return pickMention(offered[Math.min(tagAt, n - 1)]);
              }
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                return setTagOff(tagging.start);
              }
            }
            if (slashOpen && !e.nativeEvent.isComposing) {
              const n = matches.length;
              if (n && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                e.preventDefault();
                return setSlashAt((i) => (i + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
              }
              // Tab, or Enter on a desktop: the command into the box, to add to or send.
              if (n && (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && !ui.phone)) && !e.ctrlKey && !e.altKey && !e.metaKey) {
                e.preventDefault();
                return pickCommand(matches[Math.min(slashAt, n - 1)]);
              }
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                return setSlashOff(true);
              }
            }
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !ui.phone) {
              e.preventDefault();
              send();
            } else if (e.key === "Escape") {
              e.preventDefault();
              if (working) void t.stop(chat.id);
              else onHide?.();
            }
          }}
        />
        {(text || pics.length > 0 || files.length > 0) && (
          // The message being written, gone: its words and what's attached. Pressed without taking the focus, so a phone's keyboard stays up.
          <button
            type="button"
            className="ck-iconbtn ck-inputclear"
            aria-label="Clear the message"
            title="Clear the message"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => {
              setText("");
              setPics([]);
              setFiles([]);
              setSlashOff(false);
              setTagOff(undefined);
              input.current?.focus();
            }}
          >
            <XIcon size={12} />
          </button>
        )}
        {ui.phone && sendRow}
        </div>
        {!ui.phone && sendRow}
        {hint && !ui.phone && <span className="ck-caption ck-ink3">{hint}</span>}
      </footer>

      {dropping && <div className="ck-drop">Drop images or files to attach them</div>}
      {camera && (
        <CameraBox
          onTake={(photo) => void attach([photo])}
          onClose={() => {
            setCamera(false);
            input.current?.focus({ preventScroll: true });
          }}
        />
      )}
      {box && (
        <Lightbox
          pics={box.pics}
          at={box.at}
          folder={chat.folder}
          onClose={() => setBox(undefined)}
          onPick={
            box.onPick
              ? (i) => {
                  box.onPick!(i);
                  // Several to pick: the lightbox stays, its picks following; one: picked, it closes.
                  if (box.toggle) setBox((b) => b && { ...b, picked: b.picked?.includes(i) ? b.picked.filter((x) => x !== i) : [...(b.picked ?? []), i] });
                  else setBox(undefined);
                }
              : undefined
          }
          picked={box.picked}
          toggle={box.toggle}
        />
      )}
    </div>
  );
}
