import { createContext, useContext, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import {
  APPS_PROTOCOL,
  BLOCKS_EXT,
  CK_VARIABLES,
  M,
  addDays,
  dayWords,
  daysBetween,
  isDay,
  isOther,
  isRpc,
  signed,
  isAudioRef,
  styleVariables,
  tidyNumber,
  timeWords,
  today,
  weekdayOf,
  withUnit,
  type ChoiceOption,
  type FormField,
  type HostContext,
  type JsonRpcId,
  type PickGroup,
  type PickImage,
  type Question,
  type RpcMessage,
  type StatBars,
  type StatHeatmap,
  type StatTile,
  type StatsProps,
  type TallyProps,
  type TallyRow,
  type WhenProps,
} from "@btkulka/chat-blocks";
import type { AppPage, ChatBlock, ChatItem, RawAnswer } from "../types.js";
import { asBytes } from "../bytes.js";
import { useTransport, useUi } from "./context.js";
import { AudioRows } from "./audio.js";
import { CarouselView, PicsContext } from "./images.js";

// Embedded blocks in a conversation (@btkulka/chat-blocks): something Claude
// asked the person to answer, drawn on its tool row in one frame (title, the
// kind's body, its answer said back), waiting until it's answered, then
// answered or expired. Each kind draws its body with a component from the
// registry: pick, choice, confirm, form and questions are built in, an app
// adds its own with registerBlock, and an app page (a ui:// kind) is drawn by
// the app's own MCP server in a sandboxed iframe. A block put up to look at
// (shown: await_feedback with wait: false, and stats always) has nothing to
// answer; its page stays. An option labelled Other carries its own text box.

/** What a kind's component gets. */
export interface BlockProps {
  block: ChatBlock;
  /** It's waiting and can be answered here. */
  live: boolean;
  /** Answers it: with its value, or words. Resolves once the host has it (and throws what it refused). */
  answer: (a: RawAnswer) => Promise<void>;
}

export type BlockComponent = ComponentType<BlockProps>;

const registry = new Map<string, BlockComponent>();

/** A kind of block an app draws itself, in the app's own bundle: its component, for every chat on the page. Returns the undo. */
export function registerBlock(kind: string, component: BlockComponent): () => void {
  const was = registry.get(kind);
  registry.set(kind, component);
  return () => void (was ? registry.set(kind, was) : registry.delete(kind));
}

/** The component that draws a kind: one registered, an app page, or the fallback (words only). */
export function blockComponent(block: Pick<ChatBlock, "kind" | "app">): BlockComponent {
  return registry.get(block.kind) ?? (block.kind.startsWith("ui://") ? AppBlock : Fallback);
}

/** The chat the blocks are in: which are waiting, and how to answer them. */
export const BlocksContext = createContext<{ chat: string; waiting: ReadonlySet<string>; answer?: (id: string, a: RawAnswer) => Promise<void> }>({ chat: "", waiting: new Set() });

/* ----------------------------------------------------------------- frame */

const SOURCE: Record<string, string> = { questions: "Question", pick: "Pick", choice: "Choose", confirm: "Confirm", form: "Form", tally: "Log", when: "When", stats: "Stats" };

/**
 * The frame every block sits in: a title (and where it's from), a line or
 * two, the kind's body, actions, and once it's over the answer said back (or
 * why it ended). States: is-waiting, is-answered, is-expired.
 */
export function BlockFrame({ block, live, children, actions }: { block: ChatBlock; live?: boolean; children?: ReactNode; actions?: ReactNode }) {
  const said = block.answer?.value === undefined && block.answer?.text ? `“${block.answer.text}”` : block.answer?.said;
  const source = block.app ? block.app : SOURCE[block.kind];
  return (
    <section className={`cb-frame is-${block.state}${live ? " is-live" : ""}`} aria-label={block.title ?? source ?? "Claude asks"} aria-busy={block.state === "waiting" && !live ? true : undefined}>
      {(block.title || source) && (
        <header className="cb-head">
          <h3 className="cb-title">{block.title ?? "Claude asks"}</h3>
          {source && <span className="cb-source">{source}</span>}
        </header>
      )}
      {block.body && <p className="cb-text">{block.body}</p>}
      {children && <div className="cb-body">{children}</div>}
      {actions && <div className="cb-actions">{actions}</div>}
      {block.state === "answered" && said && <p className="cb-said">{said}</p>}
      {block.state === "expired" && <p className="cb-said is-expired">{block.reason ?? "It ended without an answer."}</p>}
    </section>
  );
}

/** A block's row: its frame and its kind's body, live while the host holds it waiting. One left waiting without the host (a turn that ended, a transcript read back) shows as ended. */
export function BlockRow({ item }: { item: Extract<ChatItem, { kind: "tool" }> & { block: ChatBlock } }) {
  const { waiting, answer } = useContext(BlocksContext);
  const ui = useUi();
  const held = waiting.has(item.id);
  const live = held && Boolean(answer);
  const block: ChatBlock = item.block.state === "waiting" && !held && item.state !== "running" ? { ...item.block, state: "expired", reason: "It ended without an answer." } : item.block;
  const Body = blockComponent(block);
  const send = async (a: RawAnswer) => {
    if (!answer) return;
    try {
      await answer(item.id, a);
    } catch (e) {
      ui.toast(ui.errorText(e));
      throw e;
    }
  };
  return <Body block={block} live={live} answer={send} />;
}

/* ------------------------------------------------------------- built-ins */

/** A kind the chat doesn't know: its words, answered in the chat's box. */
function Fallback({ block, live }: BlockProps) {
  return <BlockFrame block={block} live={live}>{live && <p className="cb-hint">Answer in the box below.</p>}</BlockFrame>;
}

const quietly = (p: Promise<void>) => void p.catch(() => undefined);

/** Picks, by group: which images are picked in each (an index list). */
type Picks = number[][];

/** What a pick's answer picked, read back onto its groups. */
function pickedFrom(block: ChatBlock, groups: PickGroup[]): Picks {
  const v = block.answer?.value;
  if (v === undefined) return groups.map(() => []);
  const at = (x: unknown) => (typeof x === "object" && x !== null && typeof (x as { index?: unknown }).index === "number" ? [(x as { index: number }).index] : []);
  if (Array.isArray(block.props?.groups))
    return groups.map((_, gi) => {
      const e = (v as unknown[])[gi] as { picks?: unknown[] } | undefined;
      return e?.picks ? e.picks.flatMap(at) : at(e);
    });
  return [Array.isArray(v) ? v.flatMap(at) : at(v)];
}

/**
 * Pick: one carousel, or a carousel per group. One carousel with one pick
 * answers as Pick is pressed; several to pick, or groups, are picked one at a
 * time (each group's pick checked, a pick in a group replacing the last) and
 * sent together with Submit.
 */
function PickBlock({ block, live, answer }: BlockProps) {
  const p = block.props as { images?: PickImage[]; groups?: PickGroup[]; multi?: boolean };
  const grouped = Array.isArray(p.groups);
  const groups: PickGroup[] = useMemo(() => (grouped ? p.groups! : [{ label: "", images: p.images ?? [], multi: p.multi }]), [block.props]);
  const [mine, setMine] = useState<Picks>(() => groups.map(() => []));
  const [sending, setSending] = useState(false);
  const picks = live ? mine : pickedFrom(block, groups);
  const instant = !grouped && !groups[0].multi;
  const count = picks.filter((g) => g.length).length;
  const submit = (value: unknown) => {
    setSending(true);
    quietly(answer({ value }).finally(() => setSending(false)));
  };
  const choose = (gi: number, i: number) => {
    if (instant) return submit(i);
    setMine((all) => all.map((g, j) => (j !== gi ? g : groups[gi].multi ? (g.includes(i) ? g.filter((x) => x !== i) : [...g, i]) : g[0] === i ? [] : [i])));
  };
  const value = () => (grouped ? picks.map((g, gi) => (groups[gi].multi ? g : (g[0] ?? null))) : picks[0]);
  return (
    <BlockFrame
      block={block}
      live={live}
      actions={
        live && !instant ? (
          <>
            <span className="cb-hint">{grouped ? `${count} of ${groups.length} group${groups.length === 1 ? "" : "s"} picked` : `${picks[0].length} picked`}</span>
            <span className="cb-grow" />
            <button type="button" className="cb-btn is-primary" disabled={!count || sending} onClick={() => submit(value())}>
              {grouped && count < groups.length ? "Submit, skip the rest" : "Submit"}
            </button>
          </>
        ) : undefined
      }
    >
      {groups.map((g, gi) => (
        <div key={gi} className={`cb-group${grouped ? " is-compact" : ""}`}>
          {grouped && (
            <div className="cb-grouphead">
              <span className="cb-qhead">{g.label}</span>
              <span className="cb-hint">{picks[gi].length ? (g.multi ? `${picks[gi].length} picked` : `#${picks[gi][0] + 1}`) : live ? (g.multi ? "pick any" : "pick one") : "skipped"}</span>
            </div>
          )}
          {g.images.length > 0 && g.images.every((x) => isAudioRef(x.ref)) ? (
            <AudioRows pics={g.images.map((x) => ({ ref: x.ref, alt: x.alt, name: x.name }))} picked={picks[gi]} onPick={live && !sending ? (i) => choose(gi, i) : undefined} toggle={!instant} label={g.label || undefined} />
          ) : (
            <CarouselView pics={g.images.map((x) => ({ ref: x.ref, alt: x.alt, name: x.name }))} picked={picks[gi]} onPick={live && !sending ? (i) => choose(gi, i) : undefined} toggle={!instant} label={g.label || undefined} />
          )}
        </div>
      ))}
    </BlockFrame>
  );
}

/**
 * Options to choose from, round marks for one and square for several; with `onChoose`, each a button. An Other
 * option has a text box in it (`other`, `onOther`), and `onOtherSend` answers with its words (one answer).
 */
function Options({ options, chosen, multi, onChoose, label, other, onOther, onOtherSend }: { options: ChoiceOption[]; chosen: readonly string[]; multi?: boolean; onChoose?: (label: string) => void; label?: string; other?: string; onOther?: (text: string) => void; onOtherSend?: () => void }) {
  return (
    <div className={`cb-options${multi ? " is-multi" : ""}`} role={multi ? "group" : "radiogroup"} aria-label={label}>
      {options.map((o) => {
        const on = chosen.includes(o.label);
        if (o.other || isOther(o.label))
          return <OtherOption key={o.label} option={o} on={on} multi={multi} text={other ?? ""} onChoose={onChoose ? () => onChoose(o.label) : undefined} onText={onOther} onSend={onOtherSend} />;
        return (
          <button key={o.label} type="button" className={`cb-option${on ? " is-on" : ""}`} role={multi ? "checkbox" : "radio"} aria-checked={on} disabled={!onChoose} onClick={() => onChoose?.(o.label)}>
            <span className="cb-mark" aria-hidden="true" />
            <span className="cb-optext">
              <span className="cb-oplabel">{o.label}</span>
              {o.description && o.description !== o.label && <span className="cb-opdesc">{o.description}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

const asList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : typeof v === "string" ? [v] : []);

/**
 * Choice: one option answers as it's pressed; several are ticked and sent with Submit. Other takes words in its own
 * box: Enter or its Send answers a one-answer choice, and Submit waits for them when it's ticked.
 */
function ChoiceBlock({ block, live, answer }: BlockProps) {
  const p = block.props as { options: ChoiceOption[]; multi?: boolean };
  const other = p.options.find((o) => o.other || isOther(o.label));
  const [mine, setMine] = useState<string[]>([]);
  const [words, setWords] = useState("");
  const [sending, setSending] = useState(false);
  const given = asList(block.answer?.value);
  const chosen = live ? mine : given.map((x) => (other && isOtherSaid(x) ? other.label : x));
  const typed = live ? words : otherOf(given.find(isOtherSaid) ?? "");
  const send = (value: unknown) => {
    setSending(true);
    quietly(answer({ value }).finally(() => setSending(false)));
  };
  const choose = (label: string) => {
    if (p.multi) return setMine((all) => (all.includes(label) ? all.filter((x) => x !== label) : [...all, label]));
    if (label === other?.label) return setMine([label]);
    send(label);
  };
  const needsWords = Boolean(other && mine.includes(other.label) && !words.trim());
  const value = () => mine.map((l) => (l === other?.label ? { other: words } : l));
  return (
    <BlockFrame
      block={block}
      live={live}
      actions={
        live && p.multi ? (
          <button type="button" className="cb-btn is-primary" disabled={!mine.length || needsWords || sending} onClick={() => send(value())}>
            Submit
          </button>
        ) : undefined
      }
    >
      <Options
        options={p.options}
        chosen={chosen}
        multi={p.multi}
        onChoose={live && !sending ? choose : undefined}
        label={block.title}
        other={typed}
        onOther={live ? setWords : undefined}
        onOtherSend={live && !p.multi && !sending ? () => void (words.trim() && send({ other: words })) : undefined}
      />
    </BlockFrame>
  );
}

/** Confirm: yes or no; a yes that's hard to undo is drawn as a warning. */
function ConfirmBlock({ block, live, answer }: BlockProps) {
  const p = block.props as { yes?: string; no?: string; danger?: boolean };
  const [sending, setSending] = useState(false);
  const send = (value: boolean) => {
    setSending(true);
    quietly(answer({ value }).finally(() => setSending(false)));
  };
  return (
    <BlockFrame
      block={block}
      live={live}
      actions={
        live ? (
          <>
            <button type="button" className={`cb-btn ${p.danger ? "is-danger" : "is-primary"}`} disabled={sending} onClick={() => send(true)}>
              {p.yes ?? "Yes"}
            </button>
            <button type="button" className="cb-btn" disabled={sending} onClick={() => send(false)}>
              {p.no ?? "No"}
            </button>
          </>
        ) : undefined
      }
    />
  );
}

type FieldValue = string | number | boolean;

/** Form: its fields, filled in and sent with its submit button; once answered, what was sent. */
function FormBlock({ block, live, answer }: BlockProps) {
  const p = block.props as { fields: FormField[]; submit?: string };
  const start = () => Object.fromEntries(p.fields.map((f) => [f.name, f.value ?? (f.type === "checkbox" ? false : "")])) as Record<string, FieldValue>;
  const [values, setValues] = useState<Record<string, FieldValue>>(start);
  const [words, setWords] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const answered = (block.answer?.value as Record<string, FieldValue> | undefined) ?? {};
  // A select's Other: the option picked, and its words in a box under it ("Other: XL" once answered).
  const otherIn = (f: FormField) => (f.type === "select" ? f.options?.find(isOther) : undefined);
  const shown = live ? values : { ...start(), ...Object.fromEntries(Object.entries(answered).map(([k, v]) => [k, typeof v === "string" && isOtherSaid(v) ? (otherIn(p.fields.find((f) => f.name === k)!) ?? v) : v])) };
  const wordsOf = (f: FormField) => (live ? (words[f.name] ?? "") : typeof answered[f.name] === "string" && isOtherSaid(answered[f.name] as string) ? otherOf(answered[f.name] as string) : "");
  const onOther = (f: FormField) => Boolean(otherIn(f)) && shown[f.name] === otherIn(f);
  const missing = p.fields.some((f) => (f.required && (f.type === "checkbox" ? values[f.name] !== true : String(values[f.name] ?? "").trim() === "")) || (otherIn(f) && values[f.name] === otherIn(f) && !(words[f.name] ?? "").trim()));
  const set = (name: string, v: FieldValue) => setValues((all) => ({ ...all, [name]: v }));
  const submit = () => {
    setSending(true);
    const value = Object.fromEntries(p.fields.map((f) => [f.name, otherIn(f) && values[f.name] === otherIn(f) ? { other: words[f.name] ?? "" } : values[f.name]]));
    quietly(answer({ value }).finally(() => setSending(false)));
  };
  const off = !live || sending;
  return (
    <BlockFrame
      block={block}
      live={live}
      actions={
        live ? (
          <button type="submit" form={`cb-form-${block.id}`} className="cb-btn is-primary" disabled={missing || sending}>
            {p.submit ?? "Send"}
          </button>
        ) : undefined
      }
    >
      <form id={`cb-form-${block.id}`} className="cb-body" onSubmit={(e) => (e.preventDefault(), !missing && !off && submit())}>
        {p.fields.map((f) => {
          const id = `cb-${block.id}-${f.name}`;
          const label = f.label ?? f.name;
          if (f.type === "checkbox")
            return (
              <label key={f.name} className="cb-field is-check" htmlFor={id}>
                <input id={id} type="checkbox" checked={shown[f.name] === true} disabled={off} onChange={(e) => set(f.name, e.target.checked)} />
                <span className={`cb-label${f.required ? " is-required" : ""}`}>{label}</span>
              </label>
            );
          return (
            <div key={f.name} className="cb-field">
              <label className={`cb-label${f.required ? " is-required" : ""}`} htmlFor={id}>
                {label}
              </label>
              {f.type === "textarea" ? (
                <textarea id={id} className="cb-input" value={String(shown[f.name] ?? "")} placeholder={f.placeholder} disabled={off} required={f.required} onChange={(e) => set(f.name, e.target.value)} />
              ) : f.type === "select" ? (
                <>
                  <select id={id} className="cb-input" value={String(shown[f.name] ?? "")} disabled={off} required={f.required} onChange={(e) => set(f.name, e.target.value)}>
                    <option value="">Choose…</option>
                    {f.options?.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                  {onOther(f) && (
                    <input className="cb-input cb-otherinput" value={wordsOf(f)} placeholder="Say what it is" aria-label={`${label}: other`} disabled={off} autoFocus={live} onChange={(e) => setWords((all) => ({ ...all, [f.name]: e.target.value }))} />
                  )}
                </>
              ) : (
                <input id={id} className="cb-input" type={f.type === "number" ? "number" : "text"} value={String(shown[f.name] ?? "")} placeholder={f.placeholder} disabled={off} required={f.required} onChange={(e) => set(f.name, e.target.value)} />
              )}
            </div>
          );
        })}
      </form>
    </BlockFrame>
  );
}

/** Claude Code's AskUserQuestion: each question's options; one question with one answer goes as it's pressed, otherwise Submit sends them all. */
function QuestionsBlock({ block, live, answer }: BlockProps) {
  const qs = (block.props as { questions: Question[] }).questions;
  const [mine, setMine] = useState<Record<string, string[]>>({});
  const [words, setWords] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const given = (block.answer?.value ?? {}) as Record<string, string>;
  const otherIn = (q: Question) => q.options.find((o) => o.other || isOther(o.label));
  // Read back: what isn't one of the options was typed in Other.
  const readBack = (q: Question) => {
    const g = given[q.question] ?? "";
    const parts = q.multiSelect ? g.split(", ").filter(Boolean) : g ? [g] : [];
    const labels = q.options.map((o) => o.label);
    const typed = parts.filter((x) => !labels.includes(x));
    const other = otherIn(q);
    return { chosen: [...parts.filter((x) => labels.includes(x)), ...(typed.length && other ? [other.label] : [])], typed: typed.join(", ") };
  };
  const chosen = (q: Question) => (live ? (mine[q.question] ?? []) : readBack(q).chosen);
  const typedIn = (q: Question) => (live ? (words[q.question] ?? "") : readBack(q).typed);
  const instant = qs.length === 1 && !qs[0].multiSelect;
  const send = (value: Record<string, string[] | string>) => {
    setSending(true);
    quietly(answer({ value }).finally(() => setSending(false)));
  };
  /** A question's answer: its labels, Other's words in Other's place. */
  const answerOf = (q: Question) => (mine[q.question] ?? []).map((l) => (l === otherIn(q)?.label ? (words[q.question] ?? "").trim() : l)).filter(Boolean);
  const choose = (q: Question, label: string) => {
    if (instant && label === otherIn(q)?.label) return setMine({ [q.question]: [label] });
    if (instant) return send({ [q.question]: label });
    setMine((all) => {
      const was = all[q.question] ?? [];
      return { ...all, [q.question]: q.multiSelect ? (was.includes(label) ? was.filter((x) => x !== label) : [...was, label]) : [label] };
    });
  };
  const answered = qs.filter((q) => answerOf(q).length).length;
  const unsaid = qs.some((q) => (mine[q.question] ?? []).includes(otherIn(q)?.label ?? "\0") && !(words[q.question] ?? "").trim());
  return (
    <BlockFrame
      block={qs.length === 1 ? block : { ...block, title: block.title ?? "A few questions" }}
      live={live}
      actions={
        live && !instant ? (
          <>
            <span className="cb-hint">
              {answered} of {qs.length} answered
            </span>
            <span className="cb-grow" />
            <button type="button" className="cb-btn is-primary" disabled={!answered || unsaid || sending} onClick={() => send(Object.fromEntries(qs.map((q) => [q.question, q.multiSelect ? answerOf(q) : (answerOf(q)[0] ?? "")]).filter(([, a]) => a.length)))}>
              Submit
            </button>
          </>
        ) : undefined
      }
    >
      {qs.map((q) => (
        <div key={q.question} className="cb-group">
          {qs.length > 1 && (
            <>
              {q.header && <span className="cb-qhead">{q.header}</span>}
              <p className="cb-question">{q.question}</p>
            </>
          )}
          <Options
            options={q.options}
            chosen={chosen(q)}
            multi={q.multiSelect}
            onChoose={live && !sending ? (l) => choose(q, l) : undefined}
            label={q.question}
            other={typedIn(q)}
            onOther={live ? (t) => setWords((all) => ({ ...all, [q.question]: t })) : undefined}
            onOtherSend={live && instant && !sending ? () => void ((words[q.question] ?? "").trim() && send({ [q.question]: (words[q.question] ?? "").trim() })) : undefined}
          />
        </div>
      ))}
    </BlockFrame>
  );
}

/* ----------------------------------------------------------------- Other */

/** "Other: make it teal": an Other option's answer. */
const OTHER_SAID = /^other:\s*/i;
const isOtherSaid = (s: string) => OTHER_SAID.test(s);
const otherOf = (s: string) => s.replace(OTHER_SAID, "");

/**
 * The Other option: its mark and label with a text box in the same option, whose words are the answer. Typing in it
 * chooses it; for a choice with one answer, Enter or its Send answers with the words.
 */
function OtherOption({ option, on, multi, text, onChoose, onText, onSend }: { option: ChoiceOption; on: boolean; multi?: boolean; text: string; onChoose?: () => void; onText?: (text: string) => void; onSend?: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const off = !onChoose;
  return (
    <div
      className={`cb-option is-other${on ? " is-on" : ""}${off ? " is-off" : ""}`}
      onClick={(e) => {
        if (off) return;
        if (!on) onChoose();
        if (e.target !== input.current) input.current?.focus();
      }}
    >
      <button type="button" className="cb-mark" role={multi ? "checkbox" : "radio"} aria-checked={on} aria-label={option.label} disabled={off} onClick={(e) => (e.stopPropagation(), onChoose?.())} />
      <span className="cb-optext">
        <span className="cb-oplabel">{option.label}</span>
        <span className="cb-otherrow">
          <input
            ref={input}
            className="cb-input cb-otherinput"
            value={text}
            placeholder={option.description && option.description !== option.label ? option.description : "Type your answer"}
            disabled={off}
            aria-label={`${option.label}: your answer`}
            onChange={(e) => {
              onText?.(e.target.value);
              if (!on && e.target.value.trim()) onChoose?.();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing && onSend && text.trim()) {
                e.preventDefault();
                onSend();
              }
            }}
          />
          {onSend && on && (
            <button type="button" className="cb-btn is-primary cb-othersend" disabled={!text.trim()} onClick={(e) => (e.stopPropagation(), onSend())}>
              Send
            </button>
          )}
        </span>
      </span>
    </div>
  );
}

/* ----------------------------------------------------------------- tally */

const startOf = (r: TallyRow) => r.value ?? r.last ?? r.min ?? 0;
/** A number as typed, or undefined when the box is empty. */
const typedNumber = (s: string | undefined) => (s === undefined || s.trim() === "" ? undefined : Number(s));
const fmt = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });

/** A − and + around a number box; held, a button repeats, quicker after a moment. */
function Stepper({ row, text, onText, disabled }: { row: TallyRow; text: string; onText: (text: string) => void; disabled?: boolean }) {
  const cur = useRef(text);
  cur.current = text;
  const hold = useRef<{ t?: ReturnType<typeof setTimeout>; i?: ReturnType<typeof setInterval> }>({});
  const step = row.step ?? 1;
  const bump = (d: number) => {
    const n = typedNumber(cur.current);
    let next = tidyNumber((n !== undefined && Number.isFinite(n) ? n : startOf(row)) + d * step);
    if (row.min !== undefined) next = Math.max(row.min, next);
    if (row.max !== undefined) next = Math.min(row.max, next);
    cur.current = String(next);
    onText(cur.current);
  };
  const stop = () => {
    clearTimeout(hold.current.t);
    clearInterval(hold.current.i);
    hold.current = {};
  };
  useEffect(() => stop, []);
  const press = (d: number) => (e: React.PointerEvent) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    bump(d);
    stop();
    hold.current.t = setTimeout(() => (hold.current.i = setInterval(() => bump(d), 70)), 380);
  };
  const n = typedNumber(text);
  const atMin = row.min !== undefined && n !== undefined && n <= row.min;
  const atMax = row.max !== undefined && n !== undefined && n >= row.max;
  const label = row.label ?? row.name;
  return (
    <span className="cb-step">
      <button type="button" className="cb-step__btn" aria-label={`Less ${label}`} disabled={disabled || atMin} onPointerDown={press(-1)} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), bump(-1))}>
        −
      </button>
      <input
        className="cb-step__input"
        inputMode="decimal"
        value={text}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => onText(e.target.value.replace(/[^\d.,-]/g, "").replace(",", "."))}
        onKeyDown={(e) => (e.key === "ArrowUp" ? (e.preventDefault(), bump(1)) : e.key === "ArrowDown" ? (e.preventDefault(), bump(-1)) : undefined)}
      />
      <button type="button" className="cb-step__btn" aria-label={`More ${label}`} disabled={disabled || atMax} onPointerDown={press(1)} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), bump(1))}>
        +
      </button>
    </span>
  );
}

/** One tally row: its label (and last time), the stepper, its unit or goal, and the change from last time. */
function TallyLine({ row, text, onText, disabled, compact }: { row: TallyRow; text: string; onText: (t: string) => void; disabled?: boolean; compact?: boolean }) {
  const n = typedNumber(text);
  const change = n !== undefined && Number.isFinite(n) && row.last !== undefined ? tidyNumber(n - row.last) : undefined;
  const bad = n !== undefined && (!Number.isFinite(n) || (row.min !== undefined && n < row.min) || (row.max !== undefined && n > row.max));
  return (
    <div className={`cb-tally__row${compact ? " is-compact" : ""}${bad ? " is-bad" : ""}`}>
      <span className="cb-tally__label">
        <span className="cb-tally__name">{row.label ?? row.name}</span>
        {row.last !== undefined && <span className="cb-tally__last">last {withUnit(fmt(row.last), row.target === undefined ? row.unit : undefined)}</span>}
      </span>
      <span className="cb-tally__ctl">
        <Stepper row={row} text={text} onText={onText} disabled={disabled} />
        {(row.unit || row.target !== undefined) && <span className="cb-tally__unit">{row.target !== undefined ? `of ${withUnit(fmt(row.target), row.unit)}` : row.unit}</span>}
        {change !== undefined && change !== 0 && <span className={`cb-tally__delta ${change > 0 ? "is-up" : "is-down"}`}>{signed(change)}</span>}
      </span>
      {row.target !== undefined && n !== undefined && Number.isFinite(n) && (
        <span className="cb-tally__bar" aria-hidden="true">
          <span style={{ width: `${Math.max(0, Math.min(100, (n / (row.target || 1)) * 100))}%` }} />
        </span>
      )}
    </div>
  );
}

/**
 * Tally: numbers to log, a stepper each (press-and-hold, typed edits, ↑ and ↓), with its unit or goal, the last
 * value and the change from it. Rows with the same group sit on one line under it ("Set 1": reps and weight).
 * Sent together; once answered, what was logged.
 */
function TallyBlock({ block, live, answer }: BlockProps) {
  const p = block.props as unknown as TallyProps;
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(p.rows.map((r) => [r.name, String(startOf(r))])));
  const [sending, setSending] = useState(false);
  const given = (block.answer?.value ?? {}) as Record<string, number>;
  const text = (r: TallyRow) => (live ? (vals[r.name] ?? "") : given[r.name] !== undefined ? String(given[r.name]) : "");
  const groups = useMemo(() => {
    const out: { label?: string; rows: TallyRow[] }[] = [];
    for (const r of p.rows) {
      const g = r.group ? out.find((x) => x.label === r.group) : undefined;
      if (g) g.rows.push(r);
      else out.push({ label: r.group, rows: [r] });
    }
    return out;
  }, [block.props]);
  const bad = p.rows.some((r) => {
    const n = typedNumber(vals[r.name]);
    return n !== undefined && (!Number.isFinite(n) || (r.min !== undefined && n < r.min) || (r.max !== undefined && n > r.max));
  });
  const value = () => Object.fromEntries(p.rows.map((r) => [r.name, typedNumber(vals[r.name])]).filter(([, n]) => n !== undefined));
  const empty = !Object.keys(value()).length;
  const submit = () => {
    setSending(true);
    quietly(answer({ value: value() }).finally(() => setSending(false)));
  };
  const off = !live || sending;
  return (
    <BlockFrame
      block={block}
      live={live}
      actions={
        live ? (
          <button type="button" className="cb-btn is-primary" disabled={bad || empty || sending} onClick={submit}>
            {p.submit ?? "Log it"}
          </button>
        ) : undefined
      }
    >
      <div className="cb-tally">
        {groups.map((g, gi) =>
          g.label ? (
            <div key={gi} className="cb-tally__group">
              <span className="cb-qhead">{g.label}</span>
              <div className="cb-tally__line">
                {g.rows.map((r) => (
                  <TallyLine key={r.name} row={r} text={text(r)} onText={(t) => setVals((all) => ({ ...all, [r.name]: t }))} disabled={off} compact />
                ))}
              </div>
            </div>
          ) : (
            <TallyLine key={g.rows[0].name} row={g.rows[0]} text={text(g.rows[0])} onText={(t) => setVals((all) => ({ ...all, [g.rows[0].name]: t }))} disabled={off} />
          ),
        )}
      </div>
    </BlockFrame>
  );
}

/* ------------------------------------------------------------------ when */

const WEEKDAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"];
const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
type WhenValue = string | { date: string; time: string };
const dateOfValue = (x: unknown) => (typeof x === "string" ? x : x && typeof x === "object" && typeof (x as { date?: unknown }).date === "string" ? (x as { date: string }).date : undefined);

/**
 * When: days on a calendar (weeks in rows), the ones that can't be picked dimmed, marked days with their tone and
 * what's on them, today ringed; then a time when `times` are given. Picked and sent with its button (several with
 * multi, one time for all of them); once answered, what was picked.
 */
function WhenBlock({ block, live, answer }: BlockProps) {
  const p = block.props as unknown as WhenProps;
  const now = today();
  const thisYear = Number(now.slice(0, 4));
  const suggested = (Array.isArray(p.value) ? p.value : p.value ? [p.value] : []).filter((d) => isDay(d));
  const given = block.answer?.value;
  const givenList = (Array.isArray(given) ? given : given === undefined ? [] : [given]) as unknown[];
  const givenDays = givenList.map(dateOfValue).filter((d): d is string => Boolean(d));
  const givenTime = givenList.map((x) => (x && typeof x === "object" ? (x as { time?: string }).time : undefined)).find(Boolean);
  const marks = useMemo(() => new Map((p.marks ?? []).map((m) => [m.date, m])), [block.props]);
  const anchor = [now, ...suggested, ...givenDays].sort()[0];
  const from = p.from ?? (p.to && daysBetween(anchor, p.to) < 0 ? addDays(p.to, -27) : anchor);
  const to = p.to ?? addDays(from, 27);
  const ws = p.weekStart ?? 0;
  const allowed = (d: string) => daysBetween(from, d) >= 0 && daysBetween(d, to) >= 0 && (!p.days || p.days.includes(weekdayOf(d))) && !marks.get(d)?.off;
  const [mine, setMine] = useState<string[]>(() => suggested.filter(allowed).slice(0, p.multi ? undefined : 1));
  const [time, setTime] = useState<string | undefined>();
  const [sending, setSending] = useState(false);
  const picked = live ? mine : givenDays;
  const pickedTime = live ? time : givenTime;
  const start = addDays(from, -((weekdayOf(from) - ws + 7) % 7));
  const end = addDays(to, (ws + 6 - weekdayOf(to) + 7) % 7);
  const weeks: string[][] = [];
  for (let d = start; daysBetween(d, end) >= 0; d = addDays(d, 1)) {
    if (!weeks.length || weeks[weeks.length - 1].length === 7) weeks.push([]);
    weeks[weeks.length - 1].push(d);
  }
  const choose = (d: string) => setMine((all) => (p.multi ? (all.includes(d) ? all.filter((x) => x !== d) : [...all, d].sort()) : all[0] === d ? [] : [d]));
  const ready = mine.length > 0 && (!p.times || Boolean(time));
  const submit = () => {
    const one = (d: string): WhenValue => (p.times && time ? { date: d, time } : d);
    setSending(true);
    quietly(answer({ value: p.multi ? mine.map(one) : one(mine[0]) }).finally(() => setSending(false)));
  };
  const off = !live || sending;
  const inRange = (p.marks ?? []).filter((m) => daysBetween(from, m.date) >= 0 && daysBetween(m.date, to) >= 0 && m.label);
  const range = `${dayWords(from, thisYear)} – ${dayWords(to, thisYear)}`;
  const button = p.submit ?? (!mine.length ? (p.multi ? "Pick days" : "Pick a day") : p.multi ? `Pick ${mine.length === 1 ? "1 day" : `${mine.length} days`}` : `Pick ${dayWords(mine[0], thisYear)}${time ? ` at ${timeWords(time)}` : ""}`);
  return (
    <BlockFrame
      block={block}
      live={live}
      actions={
        live ? (
          <>
            {p.times && !time && mine.length > 0 && <span className="cb-hint">Pick a time</span>}
            <span className="cb-grow" />
            <button type="button" className="cb-btn is-primary" disabled={!ready || sending} onClick={submit}>
              {button}
            </button>
          </>
        ) : undefined
      }
    >
      <div className="cb-cal" role="grid" aria-label={block.title ?? range}>
        <div className="cb-cal__week is-head" role="row">
          {Array.from({ length: 7 }, (_, i) => (i + ws) % 7).map((wd) => (
            <span key={wd} className="cb-cal__wd" role="columnheader" aria-label={WEEKDAY_NAMES[wd]} title={WEEKDAY_NAMES[wd]}>
              {WEEKDAY_LETTERS[wd]}
            </span>
          ))}
        </div>
        {weeks.map((w) => (
          <div key={w[0]} className="cb-cal__week" role="row">
            {w.map((d) => {
              const inside = daysBetween(from, d) >= 0 && daysBetween(d, to) >= 0;
              if (!inside) return <span key={d} className="cb-day is-out" role="gridcell" aria-hidden="true" />;
              const m = marks.get(d);
              const on = picked.includes(d);
              const can = allowed(d);
              const dayNum = Number(d.slice(8));
              const showMonth = dayNum === 1 || d === from;
              const label = `${dayWords(d, thisYear)}${m?.label ? `, ${m.label}` : ""}${d === now ? ", today" : ""}${can ? "" : ", can't be picked"}`;
              return (
                <button
                  key={d}
                  type="button"
                  role="gridcell"
                  className={`cb-day${on ? " is-on" : ""}${can ? "" : " is-off"}${m?.off ? " is-blocked" : ""}${d === now ? " is-today" : ""}${m?.tone ? ` is-${m.tone}` : m ? " is-marked" : ""}`}
                  aria-selected={on}
                  aria-label={label}
                  title={label}
                  disabled={off || !can}
                  onClick={() => choose(d)}
                >
                  {showMonth && <span className="cb-day__mon">{MONTH_SHORT[Number(d.slice(5, 7)) - 1]}</span>}
                  <span className="cb-day__n">{dayNum}</span>
                  {m && <span className="cb-day__dot" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      {inRange.length > 0 && (
        <div className="cb-cal__marks">
          {inRange.slice(0, 8).map((m) => (
            <span key={m.date + m.label} className={`cb-cal__mark is-${m.tone ?? "marked"}${m.off ? " is-off" : ""}`}>
              <span className="cb-day__dot" aria-hidden="true" />
              {dayWords(m.date, thisYear).replace(/^\w+ /, "")} · {m.label}
            </span>
          ))}
          {inRange.length > 8 && <span className="cb-hint">+{inRange.length - 8} more</span>}
        </div>
      )}
      {p.times && (live ? mine.length > 0 : Boolean(pickedTime)) && (
        <div className="cb-times" role="radiogroup" aria-label="Time">
          {p.times.map((t) => (
            <button key={t} type="button" role="radio" aria-checked={pickedTime === t} className={`cb-time${pickedTime === t ? " is-on" : ""}`} disabled={off} onClick={() => setTime(time === t ? undefined : t)}>
              {timeWords(t)}
            </button>
          ))}
        </div>
      )}
    </BlockFrame>
  );
}

/* ----------------------------------------------------------------- stats */

/** Recent values as a line, the last one dotted. */
function Sparkline({ values }: { values: number[] }) {
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const y = (v: number) => (hi === lo ? 14 : 26 - ((v - lo) / (hi - lo)) * 24);
  const x = (i: number) => (i / (values.length - 1)) * 100;
  const pts = values.map((v, i) => `${x(i).toFixed(2)},${y(v).toFixed(2)}`).join(" ");
  return (
    <svg className="cb-spark" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r="2.2" fill="currentColor" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function StatTileView({ t }: { t: StatTile }) {
  const good = t.delta === undefined || t.delta === 0 ? undefined : (t.delta > 0) === ((t.good ?? "up") === "up");
  const value = typeof t.value === "number" ? fmt(t.value) : t.value;
  return (
    <div className="cb-tile" aria-label={`${t.label}: ${withUnit(value, t.unit)}${t.delta !== undefined ? `, ${signed(t.delta)}` : ""}`}>
      <span className="cb-tile__label">{t.label}</span>
      <span className="cb-tile__value">
        {value}
        {t.unit && <span className="cb-tile__unit">{t.unit}</span>}
      </span>
      {(t.delta !== undefined || t.sub) && (
        <span className="cb-tile__foot">
          {t.delta !== undefined && <span className={`cb-tile__delta${good === undefined ? "" : good ? " is-good" : " is-bad"}`}>{t.delta > 0 ? "▲ " : t.delta < 0 ? "▼ " : ""}{signed(t.delta).replace(/^[+-]/, "")}</span>}
          {t.sub && <span className="cb-tile__sub">{t.sub}</span>}
        </span>
      )}
      {t.spark && <Sparkline values={t.spark} />}
    </div>
  );
}

function BarsView({ bars }: { bars: StatBars }) {
  const hi = Math.max(...bars.items.map((b) => b.value), bars.target ?? 0, 0) || 1;
  const every = bars.items.length > 14 ? Math.ceil(bars.items.length / 7) : 1;
  return (
    <div className="cb-bars">
      {(bars.title || bars.unit) && (
        <div className="cb-grouphead">
          <span className="cb-qhead">{bars.title}</span>
          <span className="cb-hint">{withUnit(fmt(hi), bars.unit)}</span>
        </div>
      )}
      <div className="cb-bars__plot" style={{ ["--cb-n" as string]: bars.items.length }}>
        {bars.target !== undefined && <span className="cb-bars__target" style={{ bottom: `${(bars.target / hi) * 100}%` }} title={`Goal: ${withUnit(fmt(bars.target), bars.unit)}`} />}
        {bars.items.map((b, i) => (
          <span key={i} className={`cb-bar${bars.target !== undefined && b.value >= bars.target ? " is-met" : ""}`} title={`${b.label}: ${withUnit(fmt(b.value), bars.unit)}`}>
            <span className="cb-bar__fill" style={{ height: `${Math.max(0, (b.value / hi) * 100)}%` }} />
          </span>
        ))}
      </div>
      <div className="cb-bars__labels" style={{ ["--cb-n" as string]: bars.items.length }}>
        {bars.items.map((b, i) => (
          <span key={i} className="cb-bars__label">
            {i % every === 0 ? b.label : ""}
          </span>
        ))}
      </div>
    </div>
  );
}

/** A calendar heatmap: a column per week, a row per weekday (Sunday first), lit by each day's value. */
function HeatmapView({ h }: { h: StatHeatmap }) {
  const from = h.from!;
  const to = h.to!;
  const thisYear = Number(today().slice(0, 4));
  const hi = h.max ?? (Math.max(0, ...Object.values(h.days)) || 1);
  const start = addDays(from, -weekdayOf(from));
  const cells: string[] = [];
  for (let d = start; daysBetween(d, to) >= 0; d = addDays(d, 1)) cells.push(d);
  const weeks = Math.ceil(cells.length / 7);
  const level = (v: number | undefined) => (!v || v <= 0 ? 0 : Math.min(4, Math.max(1, Math.ceil((v / hi) * 4))));
  const total = daysBetween(from, to) + 1;
  const lit = Object.entries(h.days).filter(([d, v]) => v > 0 && daysBetween(from, d) >= 0 && daysBetween(d, to) >= 0).length;
  const months = Array.from({ length: weeks }, (_, w) => {
    const days = cells.slice(w * 7, w * 7 + 7).filter((d) => daysBetween(from, d) >= 0 && daysBetween(d, to) >= 0);
    const first = days.find((d) => d.endsWith("-01")) ?? (w === 0 ? days[0] : undefined);
    return first ? MONTH_SHORT[Number(first.slice(5, 7)) - 1] : "";
  });
  return (
    <div className="cb-heat">
      <div className="cb-grouphead">
        <span className="cb-qhead">{h.title ?? `${dayWords(from, thisYear)} – ${dayWords(to, thisYear)}`}</span>
        <span className="cb-hint">
          {lit} of {total} days
        </span>
      </div>
      <div className="cb-heat__scroll">
        <div className="cb-heat__months" style={{ ["--cb-weeks" as string]: weeks }} aria-hidden="true">
          {months.map((m, i) => (
            <span key={i}>{m}</span>
          ))}
        </div>
        <div className="cb-heat__grid" style={{ ["--cb-weeks" as string]: weeks }} role="img" aria-label={`${lit} of ${total} days${h.title ? ` of ${h.title}` : ""}`}>
          {cells.map((d) => {
            const inside = daysBetween(from, d) >= 0 && daysBetween(d, to) >= 0;
            const v = h.days[d];
            return <span key={d} className={`cb-heat__day${inside ? ` is-l${level(v)}` : " is-out"}`} title={inside ? `${dayWords(d, thisYear)}: ${v === undefined ? "nothing" : withUnit(fmt(v), h.unit)}` : undefined} />;
          })}
        </div>
      </div>
      <div className="cb-heat__legend" aria-hidden="true">
        <span>Less</span>
        {[0, 1, 2, 3, 4].map((l) => (
          <span key={l} className={`cb-heat__day is-l${l}`} />
        ))}
        <span>More</span>
      </div>
    </div>
  );
}

/** Stats: figures to look at (tiles with their change and a sparkline, a bar series, a calendar heatmap). Never asked: it's shown. */
function StatsBlock({ block }: BlockProps) {
  const p = block.props as unknown as StatsProps;
  return (
    <BlockFrame block={block}>
      {p.tiles && (
        <div className="cb-tiles" style={{ ["--cb-n" as string]: Math.min(p.tiles.length, 4) }}>
          {p.tiles.map((t, i) => (
            <StatTileView key={i} t={t} />
          ))}
        </div>
      )}
      {p.bars && <BarsView bars={p.bars} />}
      {p.heatmap && <HeatmapView h={p.heatmap} />}
      {p.note && <p className="cb-hint">{p.note}</p>}
    </BlockFrame>
  );
}

for (const [kind, c] of Object.entries({ pick: PickBlock, choice: ChoiceBlock, confirm: ConfirmBlock, form: FormBlock, questions: QuestionsBlock, tally: TallyBlock, when: WhenBlock, stats: StatsBlock })) registry.set(kind, c);

/* ------------------------------------------------------------- app pages */

const MAX_PAGE_HEIGHT = 560;

/** A chat image as a data: address, for a page's image() (a sandboxed page can't load the chat's files). */
async function dataUrl(bytes: Uint8Array, type: string): Promise<string> {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${type};base64,${btoa(bin)}`;
}

type DisplayMode = "inline" | "fullscreen";

/** Every string in a block's props (any depth). */
function stringsIn(v: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > 8) return out;
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => stringsIn(x, out, depth + 1));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => stringsIn(x, out, depth + 1));
  return out;
}

/** One spelling of a path to compare by: forward slashes, any case (Windows' paths). */
const pathKey = (p: string) => p.trim().replace(/\\/g, "/").toLowerCase();

/**
 * An app page: the ui:// page the block's app serves, read through the chat's
 * session (transport.appPage) and drawn in a sandboxed iframe (scripts only:
 * no same origin, no forms, no popups) that talks MCP Apps over postMessage.
 * The page gets the chat's theme and the block's props, and its answer() answers
 * the block; its file() reads a file the props name (or one beside it) through
 * transport.file. Once the block's over, or with no session to read the page
 * through, the frame shows the answer without it. The iframe sits in a <dialog>
 * shown in place, so a page that asks for fullscreen goes over the whole window
 * (the dialog shown modally, in the top layer) without reloading.
 */
function AppBlock({ block, live, answer }: BlockProps) {
  const t = useTransport();
  const ui = useUi();
  const { chat } = useContext(BlocksContext);
  const { folder } = useContext(PicsContext);
  const [page, setPage] = useState<AppPage | Error>();
  const [height, setHeight] = useState(120);
  const [mode, setMode] = useState<DisplayMode>("inline");
  const modeRef = useRef<DisplayMode>("inline");
  const frame = useRef<HTMLIFrameElement>(null);
  const pagebox = useRef<HTMLDialogElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const ready = useRef(false);
  const goInline = useRef<() => void>(undefined);
  const latest = useRef({ block, live, answer });
  latest.current = { block, live, answer };

  // A waiting block's page, or one put up to look at (shown), for as long as the chat's session can read it.
  const showing = live || block.state === "shown";
  useEffect(() => {
    if (!showing || !block.app || !t.appPage) return;
    let gone = false;
    t.appPage(chat, block.app, block.kind).then(
      (p) => !gone && setPage(p),
      (e: unknown) => !gone && setPage(e instanceof Error ? e : new Error(String(e))),
    );
    return () => void (gone = true);
  }, [showing, block.id, chat]);

  // The page's box opens in place as soon as it's there.
  useEffect(() => {
    const d = pagebox.current;
    if (d && !d.open) d.show();
  }, [page]);

  // The page's messages: the handshake, its height, its answer, images, files, links, fullscreen.
  useEffect(() => {
    if (!page || page instanceof Error) return;
    const win = () => frame.current?.contentWindow;
    const post = (m: RpcMessage) => win()?.postMessage(m, "*");
    const reply = (id: JsonRpcId, result: unknown) => post({ jsonrpc: "2.0", id, result });
    const fail = (id: JsonRpcId, message: string, code = -32000) => post({ jsonrpc: "2.0", id, error: { code, message } });
    const dims = () => (modeRef.current === "fullscreen" ? { width: window.innerWidth, height: window.innerHeight } : { maxHeight: MAX_PAGE_HEIGHT });
    const context = (): HostContext => {
      const cs = box.current ? getComputedStyle(box.current) : undefined;
      const ck = Object.fromEntries(CK_VARIABLES.map((k) => [k, cs?.getPropertyValue(k).trim() ?? ""]).filter(([, v]) => v));
      const b = latest.current.block;
      return {
        toolInfo: { id: b.id, tool: { name: "await_feedback" } },
        theme: /light/.test(cs?.colorScheme ?? "") ? "light" : "dark",
        styles: { variables: styleVariables(ck) },
        displayMode: modeRef.current,
        availableDisplayModes: ["inline", "fullscreen"],
        containerDimensions: dims(),
        locale: navigator.language,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        platform: ui.phone ? "mobile" : "desktop",
        block: { title: b.title, body: b.body, app: b.app },
      };
    };
    const onMessage = (e: MessageEvent) => {
      if (e.source !== win() || !isRpc(e.data) || !("method" in e.data)) return;
      const m = e.data;
      const id = "id" in m ? m.id : undefined;
      const params = (m.params ?? {}) as Record<string, unknown>;
      const now = latest.current;
      switch (m.method) {
        case M.initialize:
          if (id !== undefined)
            reply(id, { protocolVersion: APPS_PROTOCOL, hostInfo: { name: "claude-kit", version: "0.1.0" }, hostCapabilities: { openLinks: {}, logging: {}, experimental: { [BLOCKS_EXT]: { answer: true, image: true, file: !!t.file, star: !!t.star } } }, hostContext: context() });
          return;
        case M.initialized:
          ready.current = true;
          post({ jsonrpc: "2.0", method: M.toolInput, params: { arguments: now.block.props ?? {} } });
          return;
        case M.sizeChanged:
          if (typeof params.height === "number") setHeight(Math.max(40, Math.min(MAX_PAGE_HEIGHT, Math.ceil(params.height))));
          return;
        case M.answer:
        case M.message: {
          if (id === undefined) return;
          const a: RawAnswer = m.method === M.answer ? (params as RawAnswer) : { text: String((params.content as { text?: string } | undefined)?.text ?? "") };
          if (!now.live) return fail(id, "This block isn't waiting for an answer any more.");
          now.answer(a).then(() => reply(id, {}), (err: unknown) => fail(id, err instanceof Error ? err.message : String(err)));
          return;
        }
        case M.image:
          if (id === undefined) return;
          t.image(String(params.ref ?? ""), folder).then(
            async (img) => reply(id, { url: await dataUrl(asBytes(img.bytes), img.type) }),
            (err: unknown) => fail(id, err instanceof Error ? err.message : String(err)),
          );
          return;
        case M.file: {
          if (id === undefined) return;
          if (!t.file) return fail(id, "This chat can't read files.", -32601);
          t.file(chat, now.block.id, String(params.ref ?? "")).then(
            (f) => {
              // Handed over, not copied: a 60 MB model goes across once. A view into a bigger buffer is copied out first.
              const b = asBytes(f.bytes);
              const buf = b.byteOffset === 0 && b.byteLength === b.buffer.byteLength && b.buffer instanceof ArrayBuffer ? b.buffer : b.slice().buffer;
              win()?.postMessage({ jsonrpc: "2.0", id, result: { bytes: buf, type: f.type, name: f.name, size: f.size } }, "*", [buf]);
            },
            (err: unknown) => fail(id, err instanceof Error ? err.message : String(err)),
          );
          return;
        }
        case M.star: {
          if (id === undefined) return;
          if (!t.star) return fail(id, "This chat can't keep stars.", -32601);
          const refs = Array.isArray(params.refs) ? params.refs.filter((r): r is string => typeof r === "string") : [];
          // Only files the block's props name: what Claude put up, nothing past it.
          const named = new Set(stringsIn(now.block.props).map(pathKey));
          const off = refs.find((r) => !named.has(pathKey(r)));
          if (off) return fail(id, `${off} isn't one of this block's files.`);
          t.star(refs, typeof params.on === "boolean" ? params.on : undefined).then(
            (starred) => reply(id, { starred }),
            (err: unknown) => fail(id, err instanceof Error ? err.message : String(err)),
          );
          return;
        }
        case M.openLink:
          if (id === undefined) return;
          if (typeof params.url === "string" && /^https?:\/\//i.test(params.url)) {
            ui.openLink(params.url);
            reply(id, {});
          } else fail(id, "Invalid URL");
          return;
        case M.displayMode: {
          const m = toMode(params.mode === "fullscreen" ? "fullscreen" : "inline");
          if (id !== undefined) reply(id, { mode: m });
          return;
        }
        case M.modelContext:
        case M.ping:
          if (id !== undefined) reply(id, {});
          return;
        case M.log:
          return;
        default:
          if (id !== undefined) fail(id, `${m.method} isn't available in this chat.`, -32601);
      }
    };
    // Fullscreen: the box in the top layer over the whole window; inline: back in place. The page hears where it is.
    const toMode = (m: DisplayMode): DisplayMode => {
      const d = pagebox.current;
      if (!d) return "inline";
      if (m === "fullscreen" && !d.matches(":modal")) {
        d.close();
        d.showModal();
      } else if (m === "inline" && d.matches(":modal")) {
        d.close();
        d.show();
      }
      modeRef.current = m;
      setMode(m);
      post({ jsonrpc: "2.0", method: M.contextChanged, params: { displayMode: m, containerDimensions: dims() } });
      return m;
    };
    goInline.current = () => void toMode("inline");
    const onResize = () => modeRef.current === "fullscreen" && post({ jsonrpc: "2.0", method: M.contextChanged, params: { containerDimensions: dims() } });
    window.addEventListener("message", onMessage);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("message", onMessage);
      window.removeEventListener("resize", onResize);
      goInline.current = undefined;
    };
  }, [page]);

  // The block ended (answered here, in the chat's box, or cut short): the page hears how.
  useEffect(() => {
    if (!ready.current || block.state === "waiting" || block.state === "shown") return;
    // Answered over the whole window (its Pick): back to the conversation, where Claude goes on.
    if (modeRef.current === "fullscreen") goInline.current?.();
    const win = frame.current?.contentWindow;
    if (block.state === "answered") win?.postMessage({ jsonrpc: "2.0", method: M.toolResult, params: { content: [{ type: "text", text: JSON.stringify({ answered: true, ...block.answer }) }] } }, "*");
    else win?.postMessage({ jsonrpc: "2.0", method: M.toolCancelled, params: { reason: block.reason ?? "It ended." } }, "*");
  }, [block.state]);

  const showPage = page && !(page instanceof Error);
  return (
    <BlockFrame block={block} live={live}>
      <div ref={box} className="cb-app">
        {showPage && (
          <dialog
            ref={pagebox}
            className={`cb-pagebox is-${mode}`}
            aria-label={block.title ?? `${block.app}'s page`}
            onCancel={(e) => {
              // Esc over the whole window comes back to the conversation; the block stays.
              e.preventDefault();
              goInline.current?.();
            }}
          >
            <div className="cb-pagebar">
              <span className="cb-title">{block.title ?? block.app}</span>
              <button type="button" className="cb-btn" onClick={() => goInline.current?.()} title="Back to the chat (Esc)">
                Back to the chat
              </button>
            </div>
            <iframe
              ref={frame}
              className={`cb-page${(page as AppPage).prefersBorder ? " has-border" : ""}`}
              title={block.title ?? `${block.app}'s page`}
              sandbox="allow-scripts"
              srcDoc={(page as AppPage).html}
              style={{ height }}
              referrerPolicy="no-referrer"
            />
          </dialog>
        )}
        {live && page instanceof Error && <p className="cb-error">{page.message} Answer in the box below instead.</p>}
        {block.state === "shown" && page instanceof Error && <p className="cb-hint">{page.message}</p>}
        {live && !page && !t.appPage && <p className="cb-hint">This chat can't show {block.app}'s page. Answer in the box below.</p>}
      </div>
    </BlockFrame>
  );
}
