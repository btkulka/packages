// A process's output as log lines, the way a terminal would show it.
// - A pipe read can end mid-line, so a line's unfinished end waits for the next read (one splitter per stream:
//   stdout and stderr arrive interleaved, and each has its own unfinished line).
// - A carriage return with no newline after it starts the line over (a progress bar redrawing itself), so only
//   what follows the last one is kept; "\r\n" is an ordinary line end.
// - A line is kept to `maxLine` characters and says how many more there were.

/** The longest a log line is kept by default; past it, "… (N more chars)". */
export const MAX_LINE = 4096;

export interface LineSplitter {
  /** A chunk of output in; the lines it finished out, empty ones left out. */
  push(chunk: string): string[];
  /** The stream ended: what was left unfinished, as a last line. */
  end(): string[];
}

export interface LineSplitterOptions {
  /** The longest line kept. Default MAX_LINE (4 096). */
  maxLine?: number;
}

/** Only what follows the line's last carriage return, the way a terminal ends up showing it. */
const afterReturn = (text: string) => text.slice(text.lastIndexOf("\r") + 1);

export function lineSplitter(options: LineSplitterOptions = {}): LineSplitter {
  const max = Math.max(1, Math.floor(options.maxLine ?? MAX_LINE));
  /** The unfinished line, at most `max` long, plus a "\r" at its end that may be half of a "\r\n". */
  let part = "";
  /** Characters of the unfinished line past `max`, already let go. */
  let over = 0;

  /** A line cut to `max`, counting what was cut (`more`: characters let go before it got here). */
  const capped = (text: string, more: number): string => {
    const extra = more + Math.max(0, text.length - max);
    return extra > 0 ? `${text.slice(0, max)}… (${extra} more chars)` : text;
  };

  /** A finished line: trailing returns dropped ("\r\r\n" ends a line too), then only what follows the last one. */
  const finish = (raw: string, more: number): string | undefined => {
    const trimmed = raw.replace(/\r+$/, "");
    const restarted = trimmed.includes("\r");
    const text = restarted ? afterReturn(trimmed) : trimmed;
    if (!text.length) return undefined;
    return capped(text, restarted ? 0 : more);
  };

  return {
    push(chunk) {
      if (!chunk) return [];
      const pieces = (part + chunk).replace(/\r\n/g, "\n").split("\n");
      const rest = pieces.pop()!;
      const lines: string[] = [];
      pieces.forEach((piece, i) => {
        // Only the first piece continues the unfinished line, and so carries what was let go of it.
        const line = finish(piece, i === 0 ? over : 0);
        if (line !== undefined) lines.push(line);
      });
      if (pieces.length) over = 0;
      // The unfinished rest: a "\r" at its very end may be the first half of a "\r\n" still to come, so it stays.
      const halfEnd = rest.endsWith("\r");
      let body = halfEnd ? rest.slice(0, -1) : rest;
      if (body.includes("\r")) {
        body = afterReturn(body);
        over = 0;
      }
      if (body.length > max) {
        over += body.length - max;
        body = body.slice(0, max);
      }
      part = halfEnd ? `${body}\r` : body;
      return lines;
    },
    end() {
      const line = finish(part, over);
      part = "";
      over = 0;
      return line === undefined ? [] : [line];
    },
  };
}
