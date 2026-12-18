import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import type { ChatState } from "../types.js";
import { chatWord, folderName, modelName, runningJobs } from "../words.js";
import { useClaude, useStore, useTransport, useUi } from "./context.js";
import { forgetClosed, NameField, renameChat, useRenaming } from "./chat.js";
import { ClaudeChat } from "./panel.js";
import { PastChats } from "./past.js";
import { skinProps, useSkin } from "./skin.js";
import { ClaudeMark, HistoryIcon, PlusIcon, XIcon } from "./primitives.js";

// The desk: every open chat in a page of its own, for running several at once.
// A list down the left says what each is doing (working, waiting on an answer,
// done); a click shows that one, Ctrl+click puts it beside the others (up to
// MAX_SIDE), and New chat and Past chats sit above the list. Which chats it
// shows is its own, not the panel's: the panel keeps showing whatever it was.

/** How many chats sit side by side at most. */
const MAX_SIDE = 3;

/** What the desk shows, kept while it's drawn somewhere else (a hidden tab) and back. */
let kept: string[] = [];

const dotOf = (c: ChatState) => (c.asks.length || c.status === "error" ? "alert" : c.status === "working" || runningJobs(c) ? "working" : "");

export function ClaudeDesk({ className, mark, gone }: { className?: string; mark?: ReactNode; gone?: ReactNode }) {
  const t = useTransport();
  const ui = useUi();
  const store = useStore();
  const { Tooltip } = ui.c;
  const list = useClaude((s) => s.chats);
  const past = useClaude((s) => s.past);
  const named = useRenaming();
  const skin = useSkin();
  const [shown, setShownState] = useState<string[]>(kept);
  const setShown = (ids: string[]) => setShownState((kept = ids));
  const fail = (e: unknown) => ui.toast(ui.errorText(e));

  // Closed chats leave the view; an empty view shows the current chat (or the first).
  const ids = list?.chats.map((c) => c.id) ?? [];
  const live = shown.filter((id) => ids.includes(id));
  const view = live.length ? live : list?.chats.find((c) => c.id === list.current) ? [list.current] : ids.slice(0, 1);
  const key = ids.join(" ");
  // Past chats' ids when it opened: the one picked up there comes into view once it's in the list.
  const pastFrom = useRef<string[]>(undefined);
  useEffect(() => {
    if (past) pastFrom.current = ids;
    else if (pastFrom.current) {
      const timer = setTimeout(() => (pastFrom.current = undefined), 3000);
      return () => clearTimeout(timer);
    }
  }, [past]);
  useEffect(() => {
    if (!list) return;
    forgetClosed(ids);
    const added = pastFrom.current && ids.find((id) => !pastFrom.current!.includes(id));
    if (added) {
      pastFrom.current = undefined;
      setShown([added]);
    } else if (live.length !== shown.length) setShown(live);
  }, [key]);

  // A chat started or picked back up here comes into view by itself.
  const startNew = () => {
    store.setPast(false);
    void t.newChat().then((c) => setShown([c.id]), fail);
  };

  const open = (c: ChatState, e: MouseEvent) => {
    store.setPast(false);
    if (e.ctrlKey || e.metaKey) {
      if (view.includes(c.id)) return view.length > 1 && setShown(view.filter((id) => id !== c.id));
      return setShown([...view, c.id].slice(-MAX_SIDE));
    }
    setShown([c.id]);
  };

  if (!list)
    return (
      <div {...skinProps(skin, "ck-root ck-desk", className)} aria-busy="true">
        <p className="ck-thinking ck-panel__wait">Connecting to Claude…</p>
      </div>
    );

  return (
    <div {...skinProps(skin, "ck-root ck-desk", className)} role="region" aria-label={`${ui.title}: every chat`}>
      <aside className="ck-desk__side">
        <header className="ck-head ck-desk__head">
          {mark ?? <ClaudeMark size={22} />}
          <span className="ck-col ck-grow">
            <span className="ck-headline">{ui.title}</span>
            <span className="ck-caption ck-ink3">
              {list.chats.length} open{list.chats.some((c) => dotOf(c) === "working") ? ` · ${list.chats.filter((c) => dotOf(c) === "working").length} working` : ""}
            </span>
          </span>
          {list.limits?.past !== false && (
            <Tooltip label="Past chats" sub={past ? "Back to the chats" : "Pick up an earlier conversation"}>
              <button type="button" className="ck-iconbtn" aria-label="Past chats" aria-pressed={past} onClick={() => store.setPast(!past)}>
                <HistoryIcon />
              </button>
            </Tooltip>
          )}
          <Tooltip label="New chat" sub="Shown here once it starts">
            <button type="button" className="ck-iconbtn" aria-label="New chat" onClick={startNew}>
              <PlusIcon />
            </button>
          </Tooltip>
        </header>
        <div className="ck-desk__rows" role="list" aria-label="Open chats">
          {list.chats.map((c) => {
            const on = view.includes(c.id);
            const dot = dotOf(c);
            return (
              <div key={c.id} role="listitem" className={`ck-chatrow${on ? " is-on" : ""}`}>
                {named === c.id ? (
                  <span className="ck-li ck-chatrow__open">
                    <NameField chat={c} className="ck-pasttitle" />
                  </span>
                ) : (
                  <button
                    type="button"
                    className="ck-li ck-chatrow__open"
                    aria-current={on || undefined}
                    title={on && view.length > 1 ? "Ctrl+click to take it out of view" : "Click to show · Ctrl+click to put it beside the others · double-click to rename"}
                    onClick={(e) => open(c, e)}
                    onDoubleClick={() => renameChat(c.id)}
                  >
                    <span className={`ck-chatdot${dot ? ` is-${dot}` : ""}`} />
                    <span className="ck-col ck-grow">
                      <span className="ck-pasttitle">{c.title}</span>
                      <span className="ck-caption ck-ink3 ck-where">{[chatWord(c).label, folderName(c.folder), modelName(c, list.models)].join(" · ")}</span>
                    </span>
                  </button>
                )}
                <button type="button" className="ck-iconbtn ck-chatrow__x" aria-label={`Close ${c.title}`} onClick={() => void t.close(c.id).catch(fail)}>
                  <XIcon size={12} />
                </button>
              </div>
            );
          })}
        </div>
        <p className="ck-caption ck-ink3 ck-desk__tip">Ctrl+click a chat to put it beside the others.</p>
      </aside>
      <div className="ck-desk__main">
        {past ? (
          <div className="ck-desk__past">
            <PastChats />
          </div>
        ) : view.length ? (
          view.map((id) => (
            <div key={id} className="ck-desk__col">
              <ClaudeChat id={id} where="desk" mark={mark} gone={gone} />
            </div>
          ))
        ) : (
          <div className="ck-empty ck-page__gone">
            <p className="ck-headline">No chats open.</p>
            <button type="button" className="ck-chip" onClick={startNew}>
              <PlusIcon size={14} />
              New chat
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
