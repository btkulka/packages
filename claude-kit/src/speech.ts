// A reply as it's read aloud (voice mode, Read aloud): its markdown as plain
// sentences, with what can't be said (code, tables, addresses) named instead,
// and those sentences in pieces short enough for a voice to take one at a
// time. No DOM here: a host's speak() can use them too.

const IN_CHAT = { code: "The code is in the chat.", table: "There's a table in the chat.", html: "There's a drawing in the chat." } as const;

/** A path, as it's said: its last part (D:\source\app\src\main.ts → main.ts). */
const pathWord = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;

/** One line's inline markdown, as words. */
function inline(s: string): string {
  return (
    s
      // Images say what they are; links say their words; bare addresses aren't read out.
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, alt: string) => alt.trim())
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/<?https?:\/\/[^\s>)]+>?/g, "a link")
      // Inline code: a path by its last part, short code said, long code not.
      .replace(/`([^`\n]+)`/g, (_, code: string) => (/^(?:[A-Za-z]:[\\/]|~?\/|\.\.?[\\/])\S*$/.test(code) ? pathWord(code) : code.length > 40 ? "that code" : code))
      // Paths by their last part.
      .replace(/(?<![\w/])[A-Za-z]:[\\/][^\s"'`<>|*?,;()]+/g, pathWord)
      .replace(/(?<![\w.])(?:~|\/(?:Users|home|opt|srv|var|tmp|mnt|Volumes))\/[^\s"'`<>|*?,;()]+/g, pathWord)
      // Emphasis marks and stray markup.
      .replace(/(\*\*|__|~~)(.+?)\1/g, "$2")
      .replace(/(?<![\w*])[*_](?!\s)([^*_\n]+?)(?<!\s)[*_](?![\w*])/g, "$1")
      .replace(/<\/?[a-z][^>]*>/gi, "")
      .replace(/\s+→\s+/g, " to ")
      .replace(/\s+·\s+/g, ", ")
      .replace(/\s+/g, " ")
      .trim()
  );
}

/** A line that ends a thought gets a full stop, so a heading or a list item doesn't run into the next. */
const stop = (s: string) => (!s || /[.!?:;…]["')\]]?$/.test(s) ? s : `${s}.`);

/**
 * A reply's markdown as it's said aloud: paragraphs of plain sentences. Fenced code, html and svg blocks and
 * tables become a line saying they're in the chat; headings and list items end as sentences; links, paths and
 * emphasis lose their markup.
 */
export function speakable(markdown: string): string {
  const out: string[] = [];
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  let para: string[] = [];
  const flush = () => {
    const p = para.join(" ").trim();
    if (p) out.push(p);
    para = [];
  };
  const say = (line: string) => {
    flush();
    if (out.at(-1) !== line) out.push(line);
  };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const fence = /^\s*(`{3,}|~{3,})\s*([\w-]*)/.exec(raw);
    if (fence) {
      // To the closing fence (or the end): said as one line.
      let j = i + 1;
      while (j < lines.length && !lines[j].trim().startsWith(fence[1])) j++;
      say(/^(html|svg)$/i.test(fence[2]) ? IN_CHAT.html : IN_CHAT.code);
      i = j;
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(raw)) {
      while (i + 1 < lines.length && /^\s*\|.*\|\s*$/.test(lines[i + 1])) i++;
      say(IN_CHAT.table);
      continue;
    }
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    if (/^([-*_])(\s*\1){2,}$/.test(line)) {
      flush();
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      const h = stop(inline(heading[1]));
      if (h) out.push(h);
      continue;
    }
    const item = /^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/.exec(line);
    if (item) {
      flush();
      const s = stop(inline(item[1]));
      if (s) out.push(s);
      continue;
    }
    const words = inline(line.replace(/^>\s?/, ""));
    if (words) para.push(words);
  }
  flush();
  return out.join("\n");
}

/**
 * Speech in pieces a voice takes one at a time (the browser's cuts a long one short): whole sentences, joined
 * up to `max` characters, a sentence longer than that split at its commas, then its spaces.
 */
export function speechChunks(text: string, max = 220): string[] {
  const sentences = text
    .split(/\n+/)
    .flatMap((p) => p.match(/[^.!?…]+(?:[.!?…]+["')\]]*|$)\s*/g) ?? [])
    .map((s) => s.trim())
    .filter(Boolean);
  const pieces = sentences.flatMap((s) => (s.length <= max ? [s] : splitLong(s, max)));
  const out: string[] = [];
  for (const p of pieces) {
    const last = out.at(-1);
    if (last !== undefined && last.length + 1 + p.length <= max) out[out.length - 1] = `${last} ${p}`;
    else out.push(p);
  }
  return out;
}

function splitLong(s: string, max: number): string[] {
  const out: string[] = [];
  let rest = s;
  while (rest.length > max) {
    const window = rest.slice(0, max);
    const cut = Math.max(window.lastIndexOf(", "), window.lastIndexOf("; "));
    const at = cut > max / 3 ? cut + 1 : window.lastIndexOf(" ") > max / 3 ? window.lastIndexOf(" ") : max;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}
