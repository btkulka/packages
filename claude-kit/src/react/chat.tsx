import { createPortal } from "react-dom";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import type { ChatAsk, ChatBlock, ChatCommand, ChatFile, ChatItem, ChatJob, ChatsState, ChatState, ClaudeMode, NewChatFile, ScreenContext } from "../types.js";
import { chatWord, isScheduled, modelIdName, MODES, needsSignIn, runningJobs, toolLabel, whenWord } from "../words.js";
import { BlockRow, BlocksContext } from "./blocks.js";
import { CameraBox, CameraIcon, useHasCamera } from "./camera.js";
import { useClaude, useStore, useTransport, useUi, type ClaudeUi, type Mention, type Where } from "./context.js";
import { carriesFiles, Lightbox, PicsContext, prepare, Thumb, type Pending, type Pic } from "./images.js";
import { matchMentions, mentionAt, tagOf, tagWords } from "./mentions.js";
import { MenuButton } from "./menu.js";
import { useMessageMenu } from "./messagemenu.js";
import { picksIn, picsIn } from "./picks.js";
import { ChevronDown, FileIcon, HistoryIcon, SendIcon, SkillIcon, StopIcon, XIcon, type MenuItem } from "./primitives.js";
import { PathButton, PlainText, Prose } from "./prose.js";
import { asSent, chipState, forgetChips, goingWith, markSent, toggleChip, useChipStates, useScreenContext } from "./screen.js";
import { canSpeak, Level, MicIcon, micReachable, phaseWord, speaker, SpeakerIcon, StageIcon, TalkIcon, useDictation, useSpeaking, useVoiceMode, VOICE_CONTEXT, VoiceStage } from "./voice.js";

// One chat: its conversation (what's said, each tool call, asks, blocks to
// answer), the reply being written, and the box to write in, with images and
// files pasted, dropped or picked, photos from a camera on the computer, the
// page's context as chips, and the mic (dictation, and voice mode).

/** A screen: a chip of the page's context. */
const ScreenIcon = ({ size = 12 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="4" width="18" height="12" rx="2" />
    <path d="M8 20h8M12 16v4" />
  </svg>
);

const CheckIcon = ({ size = 11 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
);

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
const DRAWN = ["kind", "id", "text", "name", "detail", "state", "result", "error", "at", "from", "to"] as const;

/** Two rows that draw the same: a chat's change brings new copies of the rows it carries, so they're compared by what they show. */
function sameItem(a: ChatItem, b: ChatItem): boolean {
  if (a === b) return true;
  const x = a as Partial<Record<(typeof DRAWN)[number], unknown>> & { images?: { id: string }[]; files?: { path: string }[] };
  const y = b as typeof x;
  if (DRAWN.some((k) => x[k] !== y[k])) return false;
  const xb = (a as { block?: ChatBlock }).block;
  const yb = (b as { block?: ChatBlock }).block;
  if (xb !== yb && (!xb || !yb || xb.id !== yb.id || xb.state !== yb.state || xb.reason !== yb.reason || xb.answer?.said !== yb.answer?.said || xb.answer?.text !== yb.answer?.text)) return false;
  if ((a as { context?: string[] }).context?.join("\n") !== (b as { context?: string[] }).context?.join("\n")) return false;
  const xi = x.images ?? [];
  const yi = y.images ?? [];
  const xf = x.files ?? [];
  const yf = y.files ?? [];
  return xi.length === yi.length && xi.every((p, i) => p.id === yi[i].id) && xf.length === yf.length && xf.every((f, i) => f.path === yf[i].path);
}

/** A row of the conversation, drawn again only when what it shows changes. */
const Row = memo(
  function Row({ item, plain, onFlip }: { item: ChatItem; plain?: boolean; onFlip?: (id: string) => void }) {
    const ui = useUi();
    if (item.kind === "you" && (item.images || item.files || item.from || item.context))
      return (
        <div className="ck-mine">
          {item.images && <Thumbs pics={item.images} />}
          {item.files && <FileChips files={item.files} ui={ui} />}
          {item.text && <Mine text={item.text}>{item.text}</Mine>}
          {(item.from || item.context) && (
            <div className="ck-from">
              {item.context?.map((label, i) => (
                <span key={i} className="ck-ctxtag" title="Went with this message, out of sight">
                  {label === VOICE_CONTEXT.label ? <MicIcon size={10} /> : <ScreenIcon size={10} />}
                  {label}
                </span>
              ))}
              {item.from && <span>{item.from}</span>}
            </div>
          )}
        </div>
      );
    if (item.kind === "you")
      return (
        <Mine text={item.text}>
          <Tagged text={item.text} />
        </Mine>
      );
    if (item.kind === "claude") return <Reply id={item.id} text={item.text} plain={!!plain} onFlip={onFlip} />;
    if (item.kind === "model") return <ModelDivider from={item.from} to={item.to} />;
    if (item.kind === "tool" && item.block) return <BlockRow item={item as Extract<ChatItem, { kind: "tool" }> & { block: ChatBlock }} />;
    // A tool the app draws its own way (ui.toolRow), else the kit's row for it.
    if (item.kind === "tool") return ui.toolRow?.(item) ?? <KitToolRow item={item} />;
    return <p className={`ck-note${item.error ? " is-error" : ""}`}>{item.text}</p>;
  },
  (prev, next) => prev.plain === next.plain && prev.onFlip === next.onFlip && sameItem(prev.item, next.item),
);

/** The person's own message, with its menu. */
function Mine({ text, children }: { text: string; children: ReactNode }) {
  const { props, menu } = useMessageMenu(text);
  return (
    <>
      <div {...props} className={`ck-you ${props.className}`}>
        {children}
      </div>
      {menu}
    </>
  );
}

/** A reply, its markdown drawn or (plain) as Claude wrote it; the button at its corner flips this one. */
function Reply({ id, text, plain, onFlip }: { id: string; text: string; plain: boolean; onFlip?: (id: string) => void }) {
  const ui = useUi();
  const { Tooltip } = ui.c;
  const label = plain ? "Show formatted" : "Show plain text";
  const now = useSpeaking();
  // Being read aloud: a line at its edge, so its corner button needn't stay over its words.
  const reading = now.speaking && now.id === id;
  const read = useReadAloud(id, text);
  const { props, menu } = useMessageMenu(text, [
    ...(onFlip && read ? [{ id: "read", label: read.label, run: read.toggle }] : []),
    ...(onFlip ? [{ id: "flip", label, run: () => onFlip(id) }] : []),
  ]);
  return (
    <>
      <div {...props} className={`ck-reply ${props.className}${plain ? " is-plain" : ""}${reading ? " is-reading" : ""}`}>
        {plain ? <PlainText text={text} /> : <Prose text={text} />}
        {onFlip && (
          <span className="ck-replytools">
            <ReadAloud id={id} text={text} />
            <Tooltip label={label}>
              <button type="button" className="ck-flip" aria-label={label} onClick={() => onFlip(id)}>
                {plain ? "Aa" : "</>"}
              </button>
            </Tooltip>
          </span>
        )}
      </div>
      {menu}
    </>
  );
}

/** Reading a reply aloud (the host's voice, or the browser's), and stopping it. Undefined where nothing can speak. */
function useReadAloud(id: string, text: string) {
  const t = useTransport();
  const ui = useUi();
  const hostSpeaks = useClaude((s) => Boolean(s.chats?.voice?.speak));
  const now = useSpeaking();
  if (!canSpeak(t, hostSpeaks)) return undefined;
  const on = now.speaking && now.id === id;
  return {
    on,
    label: on ? "Stop reading" : "Read aloud",
    toggle: () => (on ? speaker.stop() : void speaker.say(text, { transport: t, host: hostSpeaks, id, voice: ui.voice, onError: (e) => ui.toast(ui.errorText(e)) })),
  };
}

/** A reply read aloud; pressed again, it stops. */
function ReadAloud({ id, text }: { id: string; text: string }) {
  const ui = useUi();
  const read = useReadAloud(id, text);
  if (!read) return null;
  const { on, label, toggle } = read;
  return (
    <ui.c.Tooltip label={label}>
      <button
        type="button"
        className={`ck-flip ck-readaloud${on ? " is-on" : ""}`}
        aria-label={label}
        aria-pressed={on}
        onClick={toggle}
      >
        <SpeakerIcon size={12} off={on} />
      </button>
    </ui.c.Tooltip>
  );
}

/** Where the model changed: the replies below it came from `to`. */
function ModelDivider({ from, to }: { from: string; to: string }) {
  const models = useClaude((s) => s.chats?.models) ?? [];
  const before = modelIdName(from, models);
  const now = modelIdName(to, models);
  return (
    <div className="ck-divider" role="separator" title={`Switched from ${before} (${from}) to ${now} (${to})`}>
      <span>
        {before} → <strong>{now}</strong>
      </span>
    </div>
  );
}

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
/** A chip's right-click menu: rename it, close it, or close the others. */
function chipMenu(c: ChatState, list: ChatsState): MenuItem[] {
  return [
    { id: "rename", label: "Rename chat" },
    { separator: true },
    { id: "close", label: "Close chat", icon: "close" },
    { id: "close-others", label: "Close other chats", icon: "close", disabled: list.chats.length < 2 },
  ];
}

export function ChatStrip({ list }: { list: ChatsState }) {
  const t = useTransport();
  const ui = useUi();
  const strip = useRef<HTMLDivElement>(null);
  const named = useRenaming();
  // Right-click on a chip: its menu, where the pointer is.
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const onChip = (c: ChatState, item: MenuItem) => {
    setMenu(null);
    if (item.id === "rename") return renameChat(c.id);
    if (item.id === "close") return void t.close(c.id).catch((e) => ui.toast(ui.errorText(e)));
    if (item.id === "close-others") for (const o of list.chats) if (o.id !== c.id) void t.close(o.id).catch((e) => ui.toast(ui.errorText(e)));
  };
  const menuChat = menu && list.chats.find((c) => c.id === menu.id);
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
          <div
            key={c.id}
            className={`ck-chat${on ? " is-on" : ""}`}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({ id: c.id, x: e.clientX, y: e.clientY });
            }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={on}
              aria-haspopup="menu"
              className="ck-chatbtn"
              title={`${c.title} · ${chatWord(c).label} · Double-click or right-click to rename`}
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
      {menu &&
        menuChat &&
        createPortal(
          <ui.c.Menu float x={menu.x} y={menu.y} width={220} items={chipMenu(menuChat, list)} onSelect={(item: MenuItem) => onChip(menuChat, item)} onClose={() => setMenu(null)} />,
          ui.portal(),
        )}
    </div>
  );
}

// What was being typed in each chat, and the images and files waiting to go with it, survive closing the panel and switching chats.
const drafts = new Map<string, string>();
const waiting = new Map<string, Pending[]>();
const waitingFiles = new Map<string, PendingFile[]>();
/** Images on one message, at most; the API takes more, but each then has to be smaller. */
const MAX_PICS = 10;
/** The height the pinned message takes at the top of the log (two lines and its padding). */
const STUCK_ROOM = 54;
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
  forgetChips(open);
}

/** The page's context over the box: each part a chip that goes with the next message (pressed, it's left out), or a dim one Claude has already. */
function ContextChips({ chat, list }: { chat: string; list: ScreenContext[] }) {
  const { Tooltip } = useUi().c;
  useChipStates();
  return (
    <div className="ck-ctx" aria-label="What's on screen, to go with your message">
      {list.map((x) => {
        const state = chipState(chat, x);
        const [label, sub] =
          state === "going"
            ? [`${x.label} goes with your message`, "Share what’s on screen. Press to leave it out."]
            : state === "sent"
              ? [`Already shared ${x.label}`, "It went with an earlier message, as it is now. Press to send it again."]
              : [`${x.label} is left out`, "Press to send it with your message."];
        return (
          <Tooltip key={x.id} label={label} sub={sub}>
            <button type="button" className={`ck-ctxchip is-${state}`} aria-pressed={state === "going"} aria-label={label} onPointerDown={(e) => e.preventDefault()} onClick={() => toggleChip(chat, x)}>
              <ScreenIcon />
              <span className="ck-ctxlabel">{x.label}</span>
              {state === "sent" && <CheckIcon />}
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}

/** How long a recording's been going: "0:07". */
function Elapsed({ since }: { since: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.floor((Date.now() - since) / 1000));
  return <span className="ck-elapsed">{`${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`}</span>;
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
      {working && !stream && !chat.asks.length && !quiet && !(last?.kind === "tool" && last.state === "running") && <p className="ck-thinking">{chat.status === "starting" ? "Starting…" : `${chat.activity ?? "Thinking"}…`}</p>}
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
  const agent = limits?.agents?.find(a => a.id === (chat.agent ?? "claude"));
  const name = agent?.name ?? chat.agent ?? "Claude Code";
  const policy = chat.agent === "codex" ? (
    <div className="ck-row" style={{ gap: 5 }}>
      <select aria-label="Approval mode" title="Changes apply on the next turn" className="ck-chip" value={chat.approvalPolicy ?? "on-request"}
        onChange={e => void t.configure(chat.id, { approvalPolicy: e.target.value as import("../types.js").AgentApproval }).catch(e => ui.toast(ui.errorText(e)))}>
        <option value="on-request">Ask</option><option value="untrusted">Untrusted</option><option value="auto-review">Auto-review</option><option value="never">No escalation</option>
      </select>
      <select aria-label="Reasoning effort" title="Changes apply on the next turn" className="ck-chip" value={chat.effort ?? ""}
        onChange={e => void t.configure(chat.id, { effort: e.target.value as import("../types.js").AgentEffort }).catch(e => ui.toast(ui.errorText(e)))}>
        <option value="">Default effort</option>{(chat.agentModels?.find(m => m.value === (chat.pickedModel || chat.model))?.efforts ?? ["low", "medium", "high", "xhigh"]).map(e => <option key={e} value={e}>{e === "xhigh" ? "Extra high" : e[0].toUpperCase() + e.slice(1)}</option>)}
      </select>
    </div>
  ) : <span className="ck-chip" title={agent?.policy}>{name}</span>;
  const intro = useClaude((s) => s.chats?.intro);
  const modes = MODES.filter((m) => !limits?.modes || limits.modes.includes(m.value));
  // A conversational chat (the host's verbosity) shows what's said and errors, not every tool row.
  const verbosity = useClaude((s) => s.chats?.verbosity);
  // Replies shown the other way from the rest (ui.plainText): plain when replies are drawn, drawn when they're plain. Cleared with the chat.
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => setFlipped(new Set()), [chat.id]);
  const flip = useMemo(
    () => (id: string) =>
      setFlipped((f) => {
        const n = new Set(f);
        if (!n.delete(id)) n.add(id);
        return n;
      }),
    [],
  );
  const { Button, SegmentedControl, Tooltip } = ui.c;
  const [text, setText] = useState(drafts.get(chat.id) ?? "");
  const [pics, setPics] = useState<Pending[]>(waiting.get(chat.id) ?? []);
  const [files, setFiles] = useState<PendingFile[]>(waitingFiles.get(chat.id) ?? []);
  const [dropping, setDropping] = useState(false);
  // A camera plugged in (not on a phone, whose file picker has its own): the composer offers Take a photo.
  const hasCamera = useHasCamera(ui.phone);
  const [camera, setCamera] = useState(false);
  // The page's context (useClaudeContext): chips over the box, each going with the next message until Claude has it.
  const screen = useScreenContext();
  // The mic, when the host can transcribe (its voice) and this page can reach one: dictation, and voice mode.
  const voiceCan = useClaude((s) => s.chats?.voice);
  const canListen = Boolean(voiceCan?.listen && t.transcribe && ui.mic !== false && micReachable());
  const dictation = useDictation({ transport: t, chat: chat.id, onText: (words) => insertWords(words), onError: (m) => ui.toast(m) });
  // What Claude's at while it works, in plain words, for voice mode to say when it's been quiet a while.
  const runningTool = chat.status === "working" ? chat.items.findLast((it) => it.kind === "tool" && it.state === "running") : undefined;
  const doing = runningTool?.kind === "tool" ? plainly(runningTool.name, runningTool.detail) : undefined;
  const voice = useVoiceMode({
    transport: t,
    chat,
    send: (words, extra = []) => {
      pinned.current = true;
      return deliver({ text: words, pics: [], files: [] }, [VOICE_CONTEXT, ...extra]);
    },
    hostSpeaks: Boolean(voiceCan?.speak),
    voice: ui.voice,
    doing,
    onError: (m) => ui.toast(m),
  });
  const talking = voice.phase !== "off";
  // Voice mode on its stage (the orb, over the chat), or the chat with voice mode in a band over the box.
  const [voiceStage, setVoiceStage] = useState(true);
  const recording = dictation.state === "recording";
  // The mic button held (a hold talks until let go) or clicked (talks until clicked again).
  const press = useRef<{ at: number; started: boolean } | undefined>(undefined);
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
    // Its borders too (it's border-box), or a line's worth of text leaves a pixel to scroll and a scrollbar shows.
    el.style.height = `${Math.min(el.scrollHeight + el.offsetHeight - el.clientHeight, 168)}px`;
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
  }, [items.length, last, asks.length, voice.words]);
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

  // The person's message that what's on screen answers stays at the top of the log once it has scrolled up out of
  // view: the nearest one above, wherever in the conversation they've scrolled to. Clicking it goes back to it.
  // Measured on scroll, not watched with an IntersectionObserver, which says nothing when a jump takes a row past
  // the view without a frame in it.
  const yours = useMemo(() => items.filter((it) => it.kind === "you"), [items]);
  const [stuckAt, setStuckAt] = useState(-1);
  const stuck = yours[stuckAt];
  /** The rows of `yours`, in the same order. */
  const youRows = useCallback(() => log.current?.querySelectorAll<HTMLElement>(":scope > .ck-you:not(.is-live), :scope > .ck-mine") ?? [], []);
  const stick = useCallback(() => {
    const el = log.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top;
    const rows = youRows();
    let at = rows.length - 1;
    for (; at >= 0; at--) {
      const r = rows[at].getBoundingClientRect();
      if (r.bottom <= top + 1) break;
      // One of theirs is where the bar would be: it's seen itself, not covered by the one before it.
      if (r.top < top + STUCK_ROOM) return setStuckAt(-1);
    }
    setStuckAt(at);
  }, [youRows]);
  useLayoutEffect(stick, [items, stick]);
  useEffect(() => {
    const el = log.current;
    if (!el) return;
    const ro = new ResizeObserver(stick);
    ro.observe(el);
    return () => ro.disconnect();
  }, [stick]);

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

  /** A message to Claude, with the page's chips that go (and `extra` context: voice mode's); each chip sent then waits until it changes. */
  const deliver = async (m: { text: string; pics: Pending[]; files: PendingFile[] }, extra: ScreenContext[] = []) => {
    const going = goingWith(chat.id, screen);
    const context = [...going, ...extra];
    const images = m.pics.map(({ data, type, name }) => ({ data, type, name }));
    const sent: NewChatFile[] = await Promise.all(m.files.map(async (f) => (f.path ? { path: f.path, name: f.name } : { data: await toBase64(f.file as File), name: f.name, type: f.file?.type })));
    await t.send(m.text, chat.id, images.length ? images : undefined, sent.length ? sent : undefined, context.length ? asSent(context) : undefined);
    markSent(chat.id, going);
    m.pics.forEach((p) => URL.revokeObjectURL(p.url));
  };

  /** Dictated words into the box where the caret is, spaced from what's around them; the session warms as if they were typed. */
  const insertWords = (words: string) => {
    const el = input.current;
    const at = Math.min(el?.selectionStart ?? text.length, text.length);
    const before = text.slice(0, at);
    const after = text.slice(at);
    const lead = before && !/\s$/.test(before) ? " " : "";
    const trail = after && !/^\s/.test(after) ? " " : "";
    const caretAt = (before + lead + words).length;
    setText(before + lead + words + trail + after);
    setCaret(caretAt);
    requestAnimationFrame(() => {
      el?.focus({ preventScroll: true });
      el?.setSelectionRange(caretAt, caretAt);
    });
    if (!warmed.current && chat.status === "off") {
      warmed.current = true;
      void t.start(chat.id).catch(() => undefined);
    }
  };

  const send = async () => {
    // Enter (or Send) while dictating finishes it: the words land in the box to look over first.
    if (recording) return void dictation.stop();
    if (!ready) return;
    pinned.current = true;
    const sending = { text, pics, files };
    // On a phone the keyboard goes down once it's sent, so the answer has the screen.
    if (ui.phone) input.current?.blur();
    setText("");
    setPics([]);
    setFiles([]);
    try {
      await deliver(sending);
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

  const hint = chat.agent ? agent?.policy : MODES.find((m) => m.value === mode)?.hint;
  const setMode = (m: ClaudeMode) => (ui.setMode ? ui.setMode(chat, m, where) : void t.configure(chat.id, { mode: m }).catch(toastError));
  const signedOut = !chat.agent && needsSignIn(chat.error);
  const slashOpen = slashing && (matches.length > 0 || loadingCommands || commands !== undefined);

  // The mic: dictation into the box, and voice mode. In the box on a desktop (the row has no room), in the row on a phone.
  const voiceButtons = canListen && (
    <>
    {canListen && !talking && (
      <Tooltip label={recording ? "Done: write it in the box" : "Dictate"} sub={recording ? "Esc throws it away" : "Click, talk, click again. Or hold it while you talk."}>
        <button
          type="button"
          className={`ck-iconbtn ck-mic${recording ? " is-live" : ""}`}
          aria-label={recording ? "Stop dictating" : "Dictate"}
          aria-pressed={recording}
          disabled={dictation.state === "transcribing" || dictation.state === "opening"}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            press.current = { at: Date.now(), started: dictation.state === "idle" };
            if (press.current.started) void dictation.start();
          }}
          onPointerUp={() => {
            const p = press.current;
            press.current = undefined;
            if (!p) return;
            // Held: done when let go. Clicked: it keeps listening until the next click.
            if (p.started ? Date.now() - p.at > 450 : recording) void dictation.stop();
          }}
          onClick={(e) => {
            // The keyboard (Enter, Space): a click with no pointer.
            if (e.detail !== 0) return;
            if (dictation.state === "idle") void dictation.start();
            else if (recording) void dictation.stop();
          }}
        >
          <MicIcon />
        </button>
      </Tooltip>
    )}
    {canListen && (
      <Tooltip label={talking ? "End voice mode" : `Talk with ${name}`} sub={talking ? undefined : "Hands-free: say something, hear the reply, carry on"}>
        <button type="button" className={`ck-iconbtn ck-talk${talking ? " is-live" : ""}`} aria-label={talking ? "End voice mode" : `Talk with ${name}`} aria-pressed={talking} disabled={recording} onClick={() => (talking ? voice.end() : (setVoiceStage(true), void voice.start()))}>
          <TalkIcon />
        </button>
      </Tooltip>
    )}
    </>
  );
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
      {ui.phone && voiceButtons}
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
  // each mode with what it does, since five words across leave no room) and a round Send. Stop is pressed without
  // taking the focus, so the keyboard stays up; Send puts it down (send, above).
  const sendRow = ui.phone ? (
    <div className="ck-row ck-send">
      {attachButtons}
      {chat.agent ? policy : <MenuButton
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
      </MenuButton>}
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
      {chat.agent ? policy : <SegmentedControl label="How Claude asks" value={mode} onChange={(v) => setMode(v as ClaudeMode)} options={modes.map((m) => ({ value: m.value, label: m.label }))} />}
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
                stick();
              }}
            >
              {stuck?.kind === "you" && (
                <div key={stuck.id} className="ck-stuck">
                  <button
                    type="button"
                    className="ck-stuck__msg"
                    title="Go to your message"
                    onClick={() => {
                      pinned.current = false;
                      youRows()[stuckAt]?.scrollIntoView({ block: "start", behavior: "smooth" });
                    }}
                  >
                    <span className="ck-stuck__words">{stuck.text || (stuck.images?.length ? "Image" : stuck.files?.length ? "File" : "Your message")}</span>
                  </button>
                </div>
              )}
              {!items.length && chat.status !== "working" && (
                <div className="ck-empty">
                  {limits?.agents?.length && (
                    <SegmentedControl label="Chat agent" value={chat.agent ?? "claude"}
                      options={limits.agents.map(a => ({ value: a.id, label: a.name }))}
                      onChange={agent => void t.configure(chat.id, { agent }).catch(toastError)} />
                  )}
                  <p className="ck-headline">{chat.about ? `Ask about ${chat.about}.` : (ui.headline ?? "Ask anything, or ask for code.")}</p>
                  <p className="ck-callout ck-ink3">
                    {chat.agent ? `${name} in ${ui.showPath(chat.folder)}.` : intro ?? `Claude Code in ${ui.showPath(chat.folder)}, with your skills, CLAUDE.md files and MCP servers.`}{ui.emptyNote ? ` ${ui.emptyNote}` : ""}
                  </p>
                  {!chat.about && where === "panel" && limits?.past !== false && (
                    <button type="button" className="ck-chip ck-pastopen" onClick={() => store.setPast(true)}>
                      <HistoryIcon size={13} />
                      Pick up a past chat
                    </button>
                  )}
                </div>
              )}
              {(verbosity === "conversational" ? items.filter((it) => it.kind === "you" || it.kind === "claude" || it.kind === "model" || (it.kind === "tool" && it.block) || (it.kind === "note" && it.error)) : items).map((it) => (
                <Row key={it.id} item={it} plain={it.kind === "claude" ? !!ui.plainText !== flipped.has(it.id) : undefined} onFlip={it.kind === "claude" ? flip : undefined} />
              ))}
              {talking && voice.words && (
                <div className="ck-you is-live" aria-live="polite">
                  {voice.words}
                </div>
              )}
              <Live chat={chat} log={log} pinned={pinned} />
              {asks.map((a) => (
                <AskCard key={a.id} ask={a} />
              ))}
              {chat.status === "error" && (
                <div className="ck-ask">
                  <span className="ck-callout">{signedOut ? "Claude Code isn't signed in" : `${name} stopped`}</span>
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
        {talking && !voiceStage && (
          <div className={`ck-voiceband is-${voice.phase}${voice.muted ? " is-muted" : ""}`} role="status" aria-live="polite">
            <Level level={voice.level} className={voice.muted ? "is-idle" : voice.phase === "hearing" ? "is-hot" : voice.phase === "listening" || voice.phase === "held" ? "" : "is-idle"} />
            <span className="ck-voiceword">{phaseWord(voice.phase, chat, voice.muted, doing)}</span>
            <span className="ck-grow" />
            {voice.phase === "speaking" && (
              <button type="button" className="ck-chip" onClick={voice.skip}>
                Skip
              </button>
            )}
            <button type="button" className="ck-chip" aria-pressed={voice.muted} onClick={voice.toggleMute}>
              {voice.muted ? "Unmute" : "Mute"}
            </button>
            <Tooltip label="Back to voice">
              <button type="button" className="ck-iconbtn" aria-label="Back to voice" onClick={() => setVoiceStage(true)}>
                <StageIcon />
              </button>
            </Tooltip>
            <button type="button" className="ck-chip ck-voiceend" onClick={voice.end}>
              End
            </button>
          </div>
        )}
        {dictation.state !== "idle" && dictation.words && (
          <p className="ck-livewords" aria-live="polite">
            <span>{dictation.words}</span>
          </p>
        )}
        {dictation.state !== "idle" && (
          <div className="ck-recbar" role="status" aria-live="polite">
            {recording ? (
              <>
                <span className="ck-recdot" aria-hidden="true" />
                <Elapsed since={dictation.since} />
                <Level level={dictation.level} className="is-hot" />
                <span className="ck-recword">Listening. Click the mic or press Enter to finish</span>
                <span className="ck-grow" />
                <button type="button" className="ck-chip" onPointerDown={(e) => e.preventDefault()} onClick={dictation.cancel}>
                  Cancel
                </button>
              </>
            ) : (
              <span className="ck-recword">{dictation.state === "opening" ? "Opening the mic…" : "Writing it down…"}</span>
            )}
          </div>
        )}
        {screen.length > 0 && <ContextChips chat={chat.id} list={screen} />}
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
        <div className={`ck-inputbox${text || pics.length || files.length ? " has-draft" : ""}${voiceButtons && !ui.phone ? " has-voice" : ""}`}>
        <textarea
          ref={input}
          className="ck-input"
          rows={1}
          role={t.commands || ui.mentions ? "combobox" : undefined}
          aria-expanded={t.commands || ui.mentions ? slashOpen || tagOpen : undefined}
          aria-controls={slashOpen ? "ck-slash" : tagOpen ? "ck-mention" : undefined}
          aria-activedescendant={slashOpen && matches.length ? `ck-slash-${slashAt}` : tagOpen ? `ck-mention-${tagAt}` : undefined}
          placeholder={chat.blocks?.length ? "Answer above, or type your answer…" : chat.about ? `Ask about ${chat.about}…` : (ui.placeholder ?? "Ask, or ask for code…")}
          aria-label={`Message ${name}`}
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
            // Dictating: Escape throws it away (Enter, below, finishes it).
            if (recording && e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              return dictation.cancel();
            }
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
        {!ui.phone && voiceButtons && <span className="ck-voicebtns">{voiceButtons}</span>}
        {ui.phone && sendRow}
        </div>
        {!ui.phone && sendRow}
        {hint && !ui.phone && <span className="ck-caption ck-ink3">{hint}</span>}
      </footer>

      {talking && voiceStage && (
        <PicsContext.Provider value={pictures}>
          <VoiceStage voice={voice} chat={chat} doing={doing} onChat={() => setVoiceStage(false)} />
        </PicsContext.Provider>
      )}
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
