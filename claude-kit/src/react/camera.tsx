import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useUi } from "./context.js";
import { MenuButton } from "./menu.js";
import { ChevronDown } from "./primitives.js";
import { skinProps, useSkin } from "./skin.js";

// Photos from a camera on the computer (a webcam): the composer's camera
// button opens CameraBox, a live picture with Take photo, and the still joins
// the message like a pasted image. webcamStill takes one with no screen, for an
// app's own tool (Benhäus's screenshot source=webcam).

/** A camera: the composer's camera button. */
export const CameraIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.6l1.4-2h5l1.4 2h1.6A2.5 2.5 0 0 1 20 8.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5z" />
    <circle cx="12" cy="12.5" r="3.5" />
  </svg>
);

/** The camera picked last, so the next photo comes from it too. */
const KEY = "ck-camera";
const remembered = () => {
  try {
    return localStorage.getItem(KEY) ?? undefined;
  } catch {
    return undefined;
  }
};
const remember = (id: string | undefined) => {
  try {
    if (id) localStorage.setItem(KEY, id);
  } catch {
    /* no storage here: the default camera next time */
  }
};

const media = () => (typeof navigator !== "undefined" ? navigator.mediaDevices : undefined);

/** Whether this page can reach a camera at all (a phone's page over plain http can't). */
export const camerasReachable = () => Boolean(media()?.getUserMedia && media()?.enumerateDevices);

/** The cameras plugged in. Their names come once a camera has been allowed; before that they're blank. */
export async function listCameras(): Promise<MediaDeviceInfo[]> {
  if (!camerasReachable()) return [];
  return (await media()!.enumerateDevices()).filter((d) => d.kind === "videoinput");
}

/** Whether a camera is plugged in, kept up as one comes and goes. `off` doesn't look (a phone has its own camera in the file picker). */
export function useHasCamera(off = false): boolean {
  const [has, setHas] = useState(false);
  useEffect(() => {
    const md = media();
    if (off || !camerasReachable() || !md) return;
    let live = true;
    const check = () => void listCameras().then((c) => live && setHas(c.length > 0), () => undefined);
    check();
    md.addEventListener("devicechange", check);
    return () => {
      live = false;
      md.removeEventListener("devicechange", check);
    };
  }, [off]);
  return has;
}

/** Cameras that are programs, not glass (Snap Camera, OBS's, NVIDIA Broadcast…): often a blank picture, so never the first pick. */
const VIRTUAL = /virtual|snap camera|obs|droidcam|xsplit|broadcast|manycam|splitcam|mmhmm|camo\b|filteronme/i;

/** The camera's picture: the one asked for (else the one used last, else the first real one), falling back to any when that one's gone. */
async function openCamera(deviceId = remembered()): Promise<MediaStream> {
  if (!camerasReachable()) throw new Error("There's no camera to reach from here.");
  const size = { width: { ideal: 1920 }, height: { ideal: 1080 } };
  // Names are blank until a camera's been allowed; then the system's default has to do.
  deviceId ??= (await listCameras().catch(() => [])).find((c) => c.label && !VIRTUAL.test(c.label))?.deviceId;
  try {
    return await media()!.getUserMedia({ audio: false, video: deviceId ? { ...size, deviceId: { exact: deviceId } } : size });
  } catch (e) {
    const name = (e as DOMException).name;
    if (!deviceId || (name !== "OverconstrainedError" && name !== "NotFoundError")) throw e;
    return media()!.getUserMedia({ audio: false, video: size });
  }
}

const stop = (s: MediaStream | undefined) => s?.getTracks().forEach((t) => t.stop());

/** The video's frame now, as a JPEG. */
function grab(video: HTMLVideoElement): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext("2d")!.drawImage(video, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("The camera gave no picture."))), "image/jpeg", 0.9));
}

/** What went wrong with the camera, as a sentence. */
export function cameraError(e: unknown): string {
  switch ((e as DOMException)?.name) {
    case "NotAllowedError":
    case "SecurityError":
      return "The camera isn't allowed here.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "No camera found. Plug one in and try again.";
    case "NotReadableError":
    case "AbortError":
      return "The camera is busy: another app may be using it.";
    default:
      return (e as Error)?.message || "The camera didn't start.";
  }
}

/** "webcam 2026-11-24 14.32.10.jpg" */
const stillName = (d = new Date()) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `webcam ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}.jpg`;
};

/** A playing video of the stream, once its first frames are in. */
async function playing(stream: MediaStream, video = document.createElement("video")): Promise<HTMLVideoElement> {
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  await video.play();
  for (let i = 0; i < 50 && !video.videoWidth; i++) await new Promise((r) => setTimeout(r, 50));
  if (!video.videoWidth) throw new Error("The camera gave no picture.");
  return video;
}

/**
 * One photo from a camera, with nothing on screen: it starts, gives the camera a moment to set its exposure
 * (`settleMs`), takes the frame and stops. For an app's own tool; Ben's way in is CameraBox.
 */
export async function webcamStill(o: { deviceId?: string; settleMs?: number } = {}): Promise<{ blob: Blob; name: string; camera: string; width: number; height: number }> {
  const stream = await openCamera(o.deviceId);
  try {
    const video = await playing(stream);
    await new Promise((r) => setTimeout(r, o.settleMs ?? 900));
    const blob = await grab(video);
    return { blob, name: stillName(), camera: stream.getVideoTracks()[0]?.label || "Camera", width: video.videoWidth, height: video.videoHeight };
  } finally {
    stop(stream);
  }
}

/**
 * Take a photo: the camera's live picture over the window, Take photo, then the still with Retake and Attach
 * (`onTake`). More than one camera plugged in, the camera's name is a menu to switch. Esc closes; the camera
 * stops the moment it does.
 */
export function CameraBox({ onTake, onClose }: { onTake: (photo: File) => void; onClose: () => void }) {
  const ui = useUi();
  const Button = ui.c.Button;
  const root = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [camId, setCamId] = useState(remembered);
  const [cams, setCams] = useState<MediaDeviceInfo[]>([]);
  const [label, setLabel] = useState("");
  const [live, setLive] = useState(false);
  const [error, setError] = useState<string>();
  const [still, setStill] = useState<{ blob: Blob; url: string; name: string }>();
  const [flash, setFlash] = useState(0);
  const done = useRef(onClose);
  done.current = onClose;

  // The camera runs while the box is open (behind the still too, so Retake is instant), and stops with it.
  useEffect(() => {
    let stream: MediaStream | undefined;
    let gone = false;
    setLive(false);
    setError(undefined);
    openCamera(camId)
      .then(async (s) => {
        if (gone) return stop(s);
        stream = s;
        const track = s.getVideoTracks()[0];
        setLabel(track?.label || "Camera");
        const id = track?.getSettings().deviceId;
        if (id && id !== camId) remember(id);
        await playing(s, video.current!);
        if (!gone) setLive(true);
        // Allowed now, the cameras have their names.
        setCams(await listCameras());
      })
      .catch((e) => !gone && setError(cameraError(e)));
    return () => {
      gone = true;
      stop(stream);
    };
  }, [camId]);

  useEffect(() => () => void (still && URL.revokeObjectURL(still.url)), [still]);

  // The button to press has the focus: Take photo, or Attach once there's a still (Enter presses it).
  useEffect(() => {
    root.current?.querySelector<HTMLElement>("[data-ck-go]:not(:disabled)")?.focus({ preventScroll: true });
  }, [live, still]);

  // Its keys come first: Esc here closes the box, not the panel.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      done.current();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);

  const take = async () => {
    if (!video.current || !live) return;
    try {
      const blob = await grab(video.current);
      setFlash((n) => n + 1);
      setStill({ blob, url: URL.createObjectURL(blob), name: stillName() });
    } catch (e) {
      ui.toast(cameraError(e));
    }
  };
  const attach = () => {
    if (!still) return;
    onTake(new File([still.blob], still.name, { type: "image/jpeg" }));
    onClose();
  };

  return createPortal(
    <div ref={root} {...skinProps(useSkin(), "ck-root ck-lightbox ck-camera")} role="dialog" aria-modal="true" aria-label="Take a photo">
      <div className="ck-lightbox__stage" onClick={(e) => e.target === e.currentTarget && onClose()}>
        <video ref={video} className={live && !still ? "" : "is-hidden"} muted playsInline aria-label={`${label || "Camera"}, live`} />
        {still && <img src={still.url} alt="The photo just taken" />}
        {!live && !still && <p className={error ? "ck-callout ck-ink2" : "ck-thinking"}>{error ?? "Starting the camera…"}</p>}
        {flash > 0 && <span key={flash} className="ck-camera__flash" aria-hidden="true" />}
      </div>
      <div className="ck-lightbox__bar">
        {cams.length > 1 ? (
          <MenuButton
            className="ck-chip ck-camera__pick"
            label={`Camera: ${label}. Switch camera`}
            above
            items={() => cams.map((c, i) => ({ id: c.deviceId, label: c.label || `Camera ${i + 1}`, checked: c.label === label }))}
            onSelect={(item) => {
              if (!item.id || item.label === label) return;
              setStill(undefined);
              remember(item.id);
              setCamId(item.id);
            }}
          >
            <span className="ck-ell">{label}</span>
            <ChevronDown />
          </MenuButton>
        ) : (
          <span className="ck-callout ck-ell">{still ? still.name : label}</span>
        )}
        <span className="ck-grow" />
        {still ? (
          <>
            <Button variant="glass" size="sm" onClick={() => setStill(undefined)}>
              Retake
            </Button>
            <Button variant="primary" size="sm" data-ck-go="" title="Attach it to your message (Enter)" onClick={attach}>
              Attach
            </Button>
          </>
        ) : (
          <Button variant="primary" size="sm" data-ck-go="" disabled={!live} title="Take a photo (Enter)" onClick={() => void take()}>
            Take photo
          </Button>
        )}
        <button type="button" className="ck-iconbtn" title="Close (Esc)" aria-label="Close" onClick={onClose}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
    </div>,
    ui.portal(),
  );
}
