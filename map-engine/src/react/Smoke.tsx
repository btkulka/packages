import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { createSmoke, type Smoke as SmokeFx, type SmokeOptions } from "../fx/smoke.js";
import type { Vec3Like } from "../fx/lights.js";

export interface SmokeProps extends Omit<SmokeOptions, "camera"> {
  emitters: readonly Vec3Like[];
  /** Night factor 0 … 1, or a getter read every frame. */
  night: number | (() => number);
  visible?: boolean;
}

/** fx smoke in an R3F scene: rebuilt when the emitters change, ticked every frame facing the camera, disposed on unmount. */
export function Smoke({ emitters, night, visible = true, ...opts }: SmokeProps) {
  const scene = useThree((s) => s.scene);
  const smoke = useRef<SmokeFx | null>(null);
  const optsRef = useRef(opts);
  optsRef.current = opts;
  useEffect(() => {
    const s = createSmoke(scene, emitters, optsRef.current);
    smoke.current = s;
    return () => {
      s?.dispose();
      smoke.current = null;
    };
  }, [scene, emitters]);
  useFrame((state, dt) => {
    const s = smoke.current;
    if (!s) return;
    s.mesh.visible = visible;
    if (visible) s.update(dt, typeof night === "function" ? night() : night, state.camera);
  });
  return null;
}
