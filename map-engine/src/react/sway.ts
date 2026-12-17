import { useEffect } from "react";
import { useFrame } from "@react-three/fiber";
import type * as THREE from "three";
import { FX, type Fx, type SwayBand } from "../fx/sway.js";

/**
 * Keep an fx wind clock on the frame's elapsed time. Idempotent (it sets, not adds), so any number of components
 * may call it for the same `fx`.
 */
export function useFxClock(fx: Fx = FX): void {
  useFrame((state) => fx.setTime(state.clock.elapsedTime));
}

/**
 * Make a material sway while the component is mounted (and tick the wind). The patch is undone on unmount or when
 * the material changes; strength and band changes just update its uniforms.
 */
export function useSway(material: THREE.Material | null | undefined, strength: number, band?: SwayBand, fx: Fx = FX): void {
  useEffect(() => {
    if (!material) return;
    const h = fx.sway(material, strength, band);
    return () => h.undo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [material, fx]);
  useEffect(() => {
    if (!material) return;
    fx.sway(material, strength, band);
  }, [material, fx, strength, band?.[0], band?.[1]]);
  useFxClock(fx);
}
