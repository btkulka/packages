import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ChatsState, ChatState } from "../types.js";
import { chatsSignal, chatWord, folderName, modelName, runningJobs } from "../words.js";
import { useClaude, useStore, useTransport, useUi, type ClaudeUi, type Where } from "./context.js";
import { ChatStrip, ChatView, forgetClosed, NameField, renameChat, useRenaming } from "./chat.js";
import { MenuButton } from "./menu.js";
import { PastChats } from "./past.js";
import { skinProps, useSkin } from "./skin.js";
import { ChevronDown, ClaudeMark, HistoryIcon, MoreIcon, PlusIcon, XIcon, type MenuItem } from "./primitives.js";
import type { ClaudeTransport } from "../types.js";
import type { ClaudeStore } from "../client/index.js";

// The panel: a chip per chat across its top, the chat shown below, Past chats
// in its place on the clock button. It fills whatever holds it (the drawer,
// Benhäus's floating panel); ClaudeChat is one chat in a page of its own.

/** A chat's ⋯ menu: the package's items, then whatever the app makes of them (ui.menu). */
function panelMenu(chat: ChatState, models: ChatsState["models"], where: Where, t: ClaudeTransport, ui: ClaudeUi, limits?: ChatsState["limits"]): MenuItem[] {
  if (chat.agent) models = [{ value: "", name: "Default" }, ...(chat.agentModels ?? [])];
  const list = models.length ? models : [{ value: "", name: "Default" }];
  const items: MenuItem[] = [
    ...(where === "panel"
      ? [
          { id: "new", label: "New chat", icon: "plus" },
          ...(limits?.past === false ? [] : [{ id: "past", label: "Past chats", icon: "search" }]),
        ]
      : []),
    { id: "rename", label: "Rename chat" },
    { id: "close", label: "Close chat", icon: "close" },
    ...(!chat.agent && t.terminal && !ui.phone && limits?.terminal !== false ? [{ id: "terminal", label: "Continue in terminal", icon: "terminal" }] : []),
    {
      id: "model",
      label: "Model",
      icon: "sliders",
      items: list.map((m) => ({ id: `model:${m.value === "default" ? "" : m.value}`, label: m.name, checked: (m.value === "default" ? "" : m.value) === chat.pickedModel })),
    },
  ];
  return ui.menu ? ui.menu(items, chat, where) : items;
}

function onPanelMenu(item: MenuItem, chat: ChatState, where: Where, t: ClaudeTransport, ui: ClaudeUi, store: ClaudeStore) {
  const fail = (e: unknown) => ui.toast(ui.errorText(e));
  if (item.id?.startsWith("model:")) {
    const model = item.id.slice(6);
    return ui.setModel ? ui.setModel(chat, model, where) : void t.configure(chat.id, { model }).catch(fail);
  }
  if (item.id === "new") return (store.setPast(false), void t.newChat().catch(fail));
  if (item.id === "past") return store.setPast(true);
  if (item.id === "rename") return (store.setPast(false), renameChat(chat.id));
  if (item.id === "close") return void t.close(chat.id).catch(fail);
  if (item.id === "terminal" && t.terminal) return void t.terminal(chat.id).then((r) => ui.toast(`Claude Code is opening in a terminal in ${ui.showPath(r.folder)}.`), fail);
  ui.onMenu?.(item, chat, where);
}

/** A chat's ⋯ button and its menu. */
export function More({ chat, where }: { chat: ChatState; where: Where }) {
  const t = useTransport();
  const ui = useUi();
  const store = useStore();
  const models = useClaude((s) => s.chats?.models) ?? [];
  const limits = useClaude((s) => s.chats?.limits);
  return (
    <MenuButton className="ck-iconbtn" label="More" tip="More" items={() => panelMenu(chat, models, where, t, ui, limits)} onSelect={(item) => onPanelMenu(item, chat, where, t, ui, store)}>
      <MoreIcon />
    </MenuButton>
  );
}

/**
 * The panel: the chat shown (or Past chats), a chip per chat when there's more
 * than one. `hidden` chats are drawn somewhere else (a tab of their own) and
 * stay off its chips; `onHide` is its ×, and Esc in an idle chat.
 */
export function ClaudePanel({ hidden = [], onHide, className, mark }: { hidden?: string[]; onHide?: () => void; className?: string; mark?: ReactNode }) {
  const t = useTransport();
  const ui = useUi();
  const store = useStore();
  const { Tooltip } = ui.c;
  const list = useClaude((s) => s.chats);
  const past = useClaude((s) => s.past);
  const named = useRenaming();
  // On a phone the chats are a list, in the chat's place, instead of a strip of chips: the header's name opens it.
  const [picking, setPicking] = useState(false);
  const pick = (on: boolean) => {
    if (on) store.setPast(false);
    setPicking(on);
  };

  // Chats drawn elsewhere aren't the panel's: it shows another one, or a new one once every chat is elsewhere.
  const free = list?.chats.filter((c) => !hidden.includes(c.id)) ?? [];
  const chat = free.find((c) => c.id === list?.current) ?? free[0];
  useEffect(() => {
    if (!list || chat?.id === list.current) return;
    if (chat) void t.select(chat.id);
    else void t.newChat();
  }, [list?.current, chat?.id]);

  const ids = list?.chats.map((c) => c.id).join(" ");
  useEffect(() => void (ids !== undefined && forgetClosed(ids.split(" "))), [ids]);

  // Another chat coming into view (a past one picked up, a chip, Claude over MCP) leaves Past chats.
  const skin = useSkin();
  const shownId = useRef(list?.current);
  useEffect(() => {
    if (shownId.current === list?.current) return;
    shownId.current = list?.current;
    store.setPast(false);
  }, [list?.current]);
  // Past chats opened (the chat's Pick up a past chat, ⋯) leaves the list.
  useEffect(() => void (past && setPicking(false)), [past]);

  if (!list || !chat)
    return (
      <div {...skinProps(skin, "ck-root ck-panel", className)} aria-busy="true">
        <p className="ck-thinking ck-panel__wait">Connecting…</p>
      </div>
    );
  const word = chatWord(chat);
  // On a phone: whether another chat is working or waiting, a dot by the name that opens the list.
  const others = ui.phone ? chatsSignal({ ...list, chats: free.filter((c) => c.id !== chat.id) }) : undefined;

  return (
    <div {...skinProps(skin, "ck-root ck-panel", className)} role="region" aria-label={ui.title}>
      <header className="ck-head">
        {mark ?? <ClaudeMark size={22} />}
        {!ui.phone ? (
          <span className="ck-col ck-grow">
            <span className="ck-headline">{past ? "Past chats" : list.limits?.agents?.find(a => a.id === (chat.agent ?? "claude"))?.name ?? ui.title}</span>
            {past ? (
              <span className="ck-caption ck-ink3 ck-where">Pick one back up where it left off</span>
            ) : (
              <span className="ck-caption ck-ink3 ck-where" title={ui.showPath(chat.folder)}>
                {ui.showPath(chat.folder)} · {modelName(chat, list.models)}
              </span>
            )}
          </span>
        ) : named === chat.id ? (
          <span className="ck-col ck-grow">
            <NameField chat={chat} className="ck-headline" />
          </span>
        ) : (
          <button type="button" className="ck-col ck-grow ck-headpick" aria-expanded={picking} aria-label={picking ? "Back to the chat" : `${chat.title}: switch chats`} onClick={() => pick(!picking)}>
            <span className="ck-headline ck-headname">
              <span className="ck-where">{picking ? "Chats" : past ? "Past chats" : chat.title}</span>
              <ChevronDown />
              {others && !picking && <span className={`ck-chatdot is-${others}`} />}
            </span>
            <span className="ck-caption ck-ink3 ck-where">
              {picking ? `${free.length} open` : past ? "Pick one back up where it left off" : `${ui.showPath(chat.folder)} · ${modelName(chat, list.models)}`}
            </span>
          </button>
        )}
        {!past && !picking && <span className={`ck-sig ${word.cls}`}>{word.label}</span>}
        {list.limits?.past !== false && (
          <Tooltip label="Past chats" sub={past ? "Back to the chat" : "Pick up an earlier conversation"}>
            <button type="button" className="ck-iconbtn" aria-label="Past chats" aria-pressed={past} onClick={() => store.setPast(!past)}>
              <HistoryIcon />
            </button>
          </Tooltip>
        )}
        <Tooltip label="New chat" sub="Beside this one">
          <button type="button" className="ck-iconbtn" aria-label="New chat" onClick={() => (store.setPast(false), setPicking(false), void t.newChat())}>
            <PlusIcon />
          </button>
        </Tooltip>
        {!past && ui.headerActions?.(chat, "panel")}
        <More chat={chat} where="panel" />
        {onHide && (
          <Tooltip label="Hide">
            <button type="button" className="ck-iconbtn" aria-label={`Hide ${ui.title}`} onClick={onHide}>
              <XIcon />
            </button>
          </Tooltip>
        )}
      </header>

      {past ? (
        <PastChats />
      ) : ui.phone ? (
        <>
          {picking && <ChatList chats={free} current={chat.id} onDone={() => setPicking(false)} />}
          {/* The chat stays drawn under the list, so coming back finds it as it was left (scrolled up to read, say). */}
          <div className="ck-phonechat" hidden={picking}>
            <ChatView key={chat.id} chat={chat} where="panel" onHide={onHide} />
          </div>
        </>
      ) : (
        <>
          {/* One chat has no chips, except while it's being named (⋯ › Rename chat). */}
          {(free.length > 1 || free.some((c) => c.id === named)) && <ChatStrip list={{ ...list, chats: free }} />}
          <ChatView key={chat.id} chat={chat} where="panel" onHide={onHide} />
        </>
      )}
    </div>
  );
}

/**
 * The chats on a phone, in the chat's place (the header's name opens it): New chat and Past chats, then a row
 * each, saying what it's doing, where and on what, the one showing marked. A row's × closes that chat; its
 * conversation stays in Claude Code for Past chats.
 */
function ChatList({ chats, current, onDone }: { chats: ChatState[]; current: string; onDone: () => void }) {
  const t = useTransport();
  const ui = useUi();
  const store = useStore();
  const models = useClaude((s) => s.chats?.models) ?? [];
  const limits = useClaude((s) => s.chats?.limits);
  const fail = (e: unknown) => ui.toast(ui.errorText(e));
  return (
    <div className="ck-chatlist">
      <div className="ck-row ck-gap ck-chatlist__top">
        <button type="button" className="ck-chip" onClick={() => (onDone(), void t.newChat().catch(fail))}>
          <PlusIcon size={14} />
          New chat
        </button>
        {limits?.past !== false && (
          <button type="button" className="ck-chip" onClick={() => store.setPast(true)}>
            <HistoryIcon size={13} />
            Past chats
          </button>
        )}
      </div>
      <div className="ck-chatlist__rows" role="list" aria-label="Open chats">
        {chats.map((c) => {
          const on = c.id === current;
          const dot = c.asks.length || c.status === "error" ? "alert" : c.status === "working" || runningJobs(c) ? "working" : "";
          return (
            <div key={c.id} role="listitem" className={`ck-chatrow${on ? " is-on" : ""}`}>
              <button
                type="button"
                className="ck-li ck-chatrow__open"
                aria-current={on || undefined}
                onClick={() => {
                  onDone();
                  if (!on) void t.select(c.id).catch(fail);
                }}
              >
                <span className={`ck-chatdot${dot ? ` is-${dot}` : ""}`} />
                <span className="ck-col ck-grow">
                  <span className="ck-pasttitle">{c.title}</span>
                  <span className="ck-caption ck-ink3 ck-where">{[chatWord(c).label, folderName(c.folder), modelName(c, models)].join(" · ")}</span>
                </span>
              </button>
              <button type="button" className="ck-iconbtn ck-chatrow__x" aria-label={`Close ${c.title}`} onClick={() => void t.close(c.id).catch(fail)}>
                <XIcon size={12} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * One chat in a page or tab of its own (the one shown, unless `id` names
 * another), at a readable width, with its own header. `where` "window" when
 * it's a window of its own.
 */
export function ClaudeChat({ id, where = "tab", className, mark, gone }: { id?: string; where?: Where; className?: string; mark?: ReactNode; gone?: ReactNode }) {
  const list = useClaude((s) => s.chats);
  const ui = useUi();
  const named = useRenaming();
  const chat = list?.chats.find((c) => c.id === (id ?? list.current));
  const root = skinProps(useSkin(), "ck-root ck-page", className);

  if (!list) return <div {...root} aria-busy="true" />;
  if (!chat)
    return (
      <div {...root}>
        <div className="ck-empty ck-page__gone">
          {gone ?? (
            <>
              <p className="ck-headline">This chat is closed.</p>
              <p className="ck-callout ck-ink3">The conversation stays with its agent.</p>
            </>
          )}
        </div>
      </div>
    );
  const word = chatWord(chat);

  return (
    <section {...root} aria-label={`${ui.title}: ${chat.title}`} onDragOver={(e) => e.dataTransfer?.types.includes("Files") && e.preventDefault()} onDrop={(e) => e.dataTransfer?.types.includes("Files") && e.preventDefault()}>
      <header className="ck-head ck-page__head">
        {mark ?? <ClaudeMark size={22} />}
        <span className="ck-col ck-grow">
          {named === chat.id ? (
            <NameField chat={chat} className="ck-headline" />
          ) : (
            <span className="ck-headline ck-where" title="Double-click to rename" onDoubleClick={() => renameChat(chat.id)}>
              {chat.title}
            </span>
          )}
          <span className="ck-caption ck-ink3 ck-where" title={ui.showPath(chat.folder)}>
            {ui.showPath(chat.folder)} · {modelName(chat, list.models)}
          </span>
        </span>
        <span className={`ck-sig ${word.cls}`}>{word.label}</span>
        {ui.headerActions?.(chat, where)}
        <More chat={chat} where={where} />
      </header>
      <ChatView key={chat.id} chat={chat} where={where} />
    </section>
  );
}
