/** `@btkulka/map-engine/fx`: three.js effects (three is a peer dependency). */
export * from "./patch.js";
export * from "./sway.js";
export * from "./lights.js";
export * from "./smoke.js";
export * from "./charLight.js";
export * from "./motes.js";
export { radialTexture, puffTexture, puffTextureData, puffTextureCanvas } from "./textures.js";
export { WIND, windFrom, windGust, windSwing, windAt, nightFactor, type WindOpts } from "../core/wind.js";
export { MOTE_PRESETS, type MoteKind, type MotePreset } from "../core/flow.js";
