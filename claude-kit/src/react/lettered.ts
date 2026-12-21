// Voice mode's questions as lettered options (A, B, C…) to tap on the stage or
// say: an ask (yes or no), a confirm block, or a choice of one. No React here,
// so it's tested in Node.

import type { AskDecision, ChatState } from "../types.js";

export interface LetteredOption {
  letter: string;
  label: string;
  /** What answers it: an ask's decision, a confirm's true or false, a choice's label. */
  value: AskDecision | boolean | string;
}

export interface Lettered {
  /** The ask's id, or the block's (its tool call's). */
  id: string;
  kind: "ask" | "block";
  title?: string;
  options: LetteredOption[];
  /** Yes or no answers it too (an ask, a confirm). */
  yesNo: boolean;
}

const LETTERS = "ABCDEFGHIJKL";

/** The question waiting in a chat, lettered, if it's one that can be: `canReply` is whether blocks can be answered from here. */
export function lettered(chat: ChatState, canReply = true): Lettered | undefined {
  const ask = chat.asks[0];
  if (ask)
    return {
      id: ask.id,
      kind: "ask",
      title: ask.title,
      yesNo: true,
      options: [
        { letter: "A", label: "Yes", value: "allow" },
        { letter: "B", label: "No", value: "deny" },
      ],
    };
  const b = chat.blocks?.[0];
  if (!b || !canReply) return undefined;
  const p = (b.props ?? {}) as { options?: { label?: string; other?: boolean }[]; multi?: boolean; yes?: string; no?: string };
  if (b.kind === "confirm")
    return {
      id: b.id,
      kind: "block",
      title: b.title,
      yesNo: true,
      options: [
        { letter: "A", label: p.yes ?? "Yes", value: true },
        { letter: "B", label: p.no ?? "No", value: false },
      ],
    };
  if (b.kind !== "choice" || p.multi) return undefined;
  // Other is saying something else, so it gets no letter.
  const options = (p.options ?? []).filter((o): o is { label: string } => Boolean(o.label) && !o.other).slice(0, LETTERS.length);
  if (!options.length) return undefined;
  return { id: b.id, kind: "block", title: b.title, yesNo: false, options: options.map((o, i) => ({ letter: LETTERS[i], label: o.label, value: o.label })) };
}

/** How the options are read out: "A, Inline. B, Full-panel orb." */
export const optionsSaid = (l: Lettered) => l.options.map((o) => `${o.letter}, ${o.label.replace(/\s*\(([^)]*)\)/g, ", $1")}.`).join(" ");

/** What whisper writes for a letter said on its own. */
const LETTER_SOUNDS: Record<string, string> = { a: "a", ay: "a", eh: "a", hey: "a", b: "b", be: "b", bee: "b", c: "c", see: "c", sea: "c", si: "c", d: "d", dee: "d", e: "e", f: "f", eff: "f" };
const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth"];
const YES = /^(yes|yeah|yep|yup|sure|ok(ay)?|allow( it)?|go( ahead)?|do it|approve(d)?)\b/i;
const NO = /^(no|nope|nah|deny|don'?t|stop|cancel|reject)\b/i;

const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * The option someone said: its letter ("B", "option C", "let's go with A"), its place ("the second one", "the
 * last one"), yes or no where that answers it, or its label's words. Undefined when it isn't one of them (their
 * words then go as the answer).
 */
export function spokenPick(text: string, l: Lettered): LetteredOption | undefined {
  const said = plain(text);
  const core = said
    .replace(/^(?:(?:um|uh|so|okay|ok|let's|lets|let|us|go|with|i'll|ill|take|i'd|say|pick|choose|answer|option|letter|the|do|how|about)\s+)+/, "")
    .replace(/(?:\s+(?:please|one|option|then|i guess|i think))+$/, "")
    .trim();
  const letter = LETTER_SOUNDS[core] ?? (/^[a-l]$/.test(core) ? core : undefined);
  if (letter) {
    const o = l.options.find((x) => x.letter.toLowerCase() === letter);
    if (o) return o;
  }
  const nth = ORDINALS.indexOf(core);
  if (nth >= 0 && l.options[nth]) return l.options[nth];
  if (core === "last") return l.options.at(-1);
  if (l.yesNo) {
    if (YES.test(said)) return l.options[0];
    if (NO.test(said)) return l.options[1];
  }
  // The words of one label (and only one) in what was said, or what was said the start of a label.
  const hits = l.options.filter((o) => {
    const label = plain(o.label);
    return label && (` ${said} `.includes(` ${label} `) || (core.length >= 4 && label.startsWith(core)));
  });
  return hits.length === 1 ? hits[0] : undefined;
}
