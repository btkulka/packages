import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { createMotes, type Motes as MotesFx, type MotesOptions } from "../fx/motes.js";
import type { Vec3Like } from "../fx/lights.js";

export interface MotesProps extends MotesOptions {
  /** The world point the motes' box follows, or a getter read every frame. Default the camera. */
  focus?: Vec3Like | (() => Vec3Like);
  /** Night factor 0 … 1, or a getter read every frame. Default 1. */
  night?: number | (() => number);
  visible?: boolean;
}

/**
 * fx motes in an R3F scene: rebuilt when the weather's shape changes (kind, seed, count, scale, box), ticked every
 * frame, disposed on unmount. `groundAt` and `mask` are read through refs, so a new closure never rebuilds them.
 */
export function Motes({ focus, night = 1, visible = true, ...opts }: MotesProps) {
  const scene = useThree((s) => s.scene);
  const motes = useRef<MotesFx | null>(null);
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const { kind, seed, count, unit, radius, height } = opts;
  useEffect(() => {
    const o = optsRef.current;
    const m = createMotes(scene, {
      ...o,
      groundAt: o.groundAt && ((x, z) => optsRef.current.groundAt!(x, z)),
      mask: o.mask && ((x, z) => optsRef.current.mask?.(x, z) ?? 1),
    });
    motes.current = m;
    return () => {
      m.dispose();
      motes.current = null;
    };
  }, [scene, kind, seed, count, unit, radius, height]);
  useFrame((state, dt) => {
    const m = motes.current;
    if (!m) return;
    m.points.visible = visible;
    if (!visible) return;
    const f = typeof focus === "function" ? focus() : focus ?? state.camera.position;
    m.update(dt, f, typeof night === "function" ? night() : night);
  });
  return null;
}
