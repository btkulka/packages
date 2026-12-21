import { useEffect, useRef, useState, useContext } from "react";
import { useUi } from "./context.js";
import { useAudioUrl, PicsContext } from "./images.js";
import type { Pic } from "./picks.js";

// An audio file in the chat as a small player: play or pause, a scrubber, the
// time, and its name. The clip is read through the host the first time it's
// played (images.tsx's useAudioUrl), not when the reply is drawn, and playing
// one pauses whichever was playing. Drawn for a reply's own-line
// ![what](clip.mp3), and for each row of a pick block's audio.

let playing: HTMLAudioElement | undefined;

const clock = (s: number) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "0:00");

/** What a clip is called: its caption, else its file's name. */
const nameOf = (p: Pic) => p.alt || p.name || p.ref.split(/[\/]/).pop()?.replace(/\?.*$/, "") || "Audio";

export function AudioPlayer({ pic, compact }: { pic: Pic; compact?: boolean }) {
  const { folder } = useContext(PicsContext);
  const { errorText } = useUi();
  const [want, setWant] = useState(false);
  const { url, error } = useAudioUrl(pic.ref, folder, want);
  const el = useRef<HTMLAudioElement>(null);
  const [on, setOn] = useState(false);
  const [at, setAt] = useState(0);
  const [length, setLength] = useState(0);
  const [failed, setFailed] = useState<string>();

  // Played, and its bytes just arrived: start.
  useEffect(() => {
    if (url && want && el.current && el.current.paused && !on) void el.current.play().catch((e) => setFailed(errorText(e)));
  }, [url]);
  useEffect(() => () => void (playing === el.current && (playing = undefined)), []);

  const toggle = () => {
    const a = el.current;
    if (!want || !a) return setWant(true);
    if (a.paused) void a.play().catch((e) => setFailed(errorText(e)));
    else a.pause();
  };
  const name = nameOf(pic);
  const problem = error ?? failed;

  return (
    <div className={`ck-audio${compact ? " is-compact" : ""}${on ? " is-playing" : ""}`} role="group" aria-label={`Audio: ${name}`}>
      <button type="button" className="ck-audio__play" aria-label={`${on ? "Pause" : "Play"} ${name}`} aria-pressed={on} onClick={toggle} disabled={!!error}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          {on ? <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /> : <path d="M8 5.5v13a.8.8 0 0 0 1.2.7l10.4-6.5a.8.8 0 0 0 0-1.4L9.2 4.8A.8.8 0 0 0 8 5.5z" />}
        </svg>
      </button>
      <span className="ck-audio__name" title={pic.ref}>
        {name}
      </span>
      <input
        className="ck-audio__scrub"
        type="range"
        min={0}
        max={length || 1}
        step="any"
        value={Math.min(at, length || 1)}
        aria-label={`Position in ${name}`}
        aria-valuetext={`${clock(at)} of ${clock(length)}`}
        disabled={!url || !length}
        onChange={(e) => {
          const t = Number(e.target.value);
          if (el.current) el.current.currentTime = t;
          setAt(t);
        }}
      />
      <span className="ck-audio__time">{problem ? "Can't play" : `${clock(at)} / ${clock(length)}`}</span>
      {url && (
        <audio
          ref={el}
          src={url}
          preload="auto"
          onLoadedMetadata={(e) => setLength(e.currentTarget.duration)}
          onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)}
          onPlay={(e) => {
            if (playing && playing !== e.currentTarget) playing.pause();
            playing = e.currentTarget;
            setOn(true);
          }}
          onPause={() => setOn(false)}
          onEnded={() => (setOn(false), setAt(0))}
          onError={() => setFailed("That file didn't play.")}
        />
      )}
    </div>
  );
}

/** Clips one under another (a reply's run of audio lines). */
export function AudioList({ clips }: { clips: Pic[] }) {
  return (
    <div className="ck-audios">
      {clips.map((c, i) => (
        <AudioPlayer key={`${c.ref}:${i}`} pic={c} />
      ))}
    </div>
  );
}

/**
 * A pick block's audio: a player per row with its Pick, the picked ones outlined and marked. Same contract as
 * images.tsx's CarouselView (`onPick`: none, no Pick; `toggle`: a picked row's button takes it back).
 */
export function AudioRows({ pics, picked, onPick, toggle, label }: { pics: Pic[]; picked: readonly number[]; onPick?: (i: number) => void; toggle?: boolean; label?: string }) {
  return (
    <div className="ck-audios" role="group" aria-label={`${label ? `${label}: ` : ""}${pics.length} clips${onPick ? (toggle ? ", pick any" : ", pick one") : ""}`}>
      {pics.map((p, i) => {
        const on = picked.includes(i);
        return (
          <div key={`${p.ref}:${i}`} className={`ck-audiorow${on ? " is-picked" : ""}`}>
            <span className="ck-audiorow__n">{i + 1}</span>
            <AudioPlayer pic={p} compact />
            {onPick ? (
              <button type="button" className={`cb-btn${on ? "" : " is-primary"}`} aria-pressed={on} onClick={() => onPick(i)}>
                {on ? (toggle ? "Unpick" : "Picked") : "Pick"}
              </button>
            ) : (
              on && <span className="ck-audiorow__done">Picked</span>
            )}
          </div>
        );
      })}
    </div>
  );
}
