// Things said in voice mode that the screen does itself instead of sending:
// pausing Claude's voice and carrying on, hearing the last reply again, a
// shorter or longer take, and talking faster or slower. No React here, so
// it's tested in Node.

export type VoiceCommand = "hold" | "go" | "again" | "shorter" | "longer" | "faster" | "slower";

const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// Each the whole of what was said, give or take a "claude", "please" or "sorry" around it.
const COMMANDS: [VoiceCommand, RegExp][] = [
  ["hold", /^(hold on|hang on|wait|wait a (sec|second|minute)|one (sec|second)|pause|hold up|stop talking|shh+|quiet)$/],
  ["go", /^(go on|go ahead|keep going|carry on|continue|resume|okay go on|ok go on|you can go on)$/],
  ["again", /^(say that again|repeat that|repeat|come again|what did you say|what was that|say it again|one more time)$/],
  ["shorter", /^(shorter|say that shorter|make it shorter|too long|tl ?dr|sum (it|that) up|give me the gist|just the gist|summari[sz]e (it|that))$/],
  ["longer", /^(more detail|more details|go deeper|tell me more|elaborate|explain more|say more|more on that|in more detail)$/],
  ["faster", /^(talk faster|speak faster|faster|speed up|speed it up|go faster|you can talk faster|talk a (bit|little) faster)$/],
  ["slower", /^(talk slower|speak slower|slower|slow down|slow it down|go slower|talk a (bit|little) slower|speak more slowly)$/],
];

/** The command said, if what was said is one. */
export function voiceCommand(text: string): VoiceCommand | undefined {
  const t = plain(text)
    .replace(/^(?:(?:hey|ok|okay|um|uh|claude|sorry|please|can you|could you)\s+)+/, "")
    .replace(/(?:\s+(?:please|claude|thanks|for me))+$/, "")
    .trim();
  return COMMANDS.find(([, re]) => re.test(t))?.[0];
}
