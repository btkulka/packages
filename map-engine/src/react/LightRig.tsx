import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { createLightRig, type LightRig as Rig, type LightRigOptions, type LightSource, type Vec3Like } from "../fx/lights.js";

export interface LightRigProps extends Omit<LightRigOptions, "scene" | "sources"> {
  sources: readonly LightSource[];
  /** The point the real lights gather round. Default the controls' target, else the camera's position. */
  focus?: Vec3Like | (() => Vec3Like);
  /** Night factor 0 … 1, or a getter read every frame (e.g. a uniform your sky moves). */
  night: number | (() => number);
}

/**
 * The fx light rig in an R3F scene: made once per scene and light-pool size (so the PointLight count never changes and
 * materials don't recompile), sources swapped in place, ticked every frame, disposed on unmount.
 */
export function LightRig({ sources, focus, night, ...opts }: LightRigProps) {
  const scene = useThree((s) => s.scene);
  const rig = useRef<Rig | null>(null);
  const { realLights, shadowLights } = opts;
  const optsRef = useRef(opts);
  optsRef.current = opts;
  useEffect(() => {
    const r = createLightRig({ ...optsRef.current, scene, sources });
    rig.current = r;
    return () => {
      r.dispose();
      rig.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, realLights, shadowLights]);
  useEffect(() => rig.current?.setSources(sources), [sources]);
  useFrame((state) => {
    const r = rig.current;
    if (!r) return;
    const target = (state.controls as unknown as { target?: THREE.Vector3 } | null)?.target ?? state.camera.position;
    const f = typeof focus === "function" ? focus() : (focus ?? target);
    r.update(f, typeof night === "function" ? night() : night, state.clock.elapsedTime);
  });
  return null;
}
