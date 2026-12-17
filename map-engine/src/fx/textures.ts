/**
 * The small procedural textures fx draws with, made from data so they work without a DOM (node tests, workers).
 * Apps can hand in their own texture wherever one is used.
 */
import * as THREE from "three";

/**
 * A soft white radial falloff (rgb white, alpha falling off): the same stops Starfall's glow and pool canvas drew
 * (1 at the centre, 0.55 at a quarter, 0.16 at 60 %, 0 at the rim), sampled at pixel centres.
 */
export function radialTexture(size = 64): THREE.DataTexture {
  const stops: Array<[number, number]> = [[0, 1], [0.25, 0.55], [0.6, 0.16], [1, 0]];
  const alpha = (d: number) => {
    if (d >= 1) return 0;
    for (let i = 1; i < stops.length; i++) {
      const [d1, a1] = stops[i]!;
      if (d <= d1) {
        const [d0, a0] = stops[i - 1]!;
        return a0 + ((a1 - a0) * (d - d0)) / (d1 - d0);
      }
    }
    return 0;
  };
  const data = new Uint8Array(size * size * 4);
  const r = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - r, y + 0.5 - r) / r;
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = Math.round(alpha(d) * 255);
    }
  }
  return finish(new THREE.DataTexture(data, size, size, THREE.RGBAFormat));
}

/**
 * A soft toon cloud puff without a canvas: overlapping lobes in three bands (a cool shadow offset down-right, the
 * body, a highlight up-left), edges feathered. Close to Starfall's canvas puff; used when there's no DOM.
 */
export function puffTextureData(size = 128): THREE.DataTexture {
  const lobes: Array<[number, number, number]> = [[0.5, 0.56, 0.3], [0.33, 0.6, 0.22], [0.67, 0.6, 0.22], [0.42, 0.42, 0.22], [0.6, 0.44, 0.2]];
  // Canvas y runs down; DataTexture row 0 is the bottom (flipY false), so flip v.
  const layers: Array<{ rgb: number; dx: number; dy: number; k: number; feather: number }> = [
    { rgb: 0xbd / 255, dx: 0.02, dy: 0.04, k: 1, feather: 3 / size },
    { rgb: 0xeb / 255, dx: -0.005, dy: -0.01, k: 0.9, feather: 2 / size },
    { rgb: 0xfb / 255, dx: -0.03, dy: -0.05, k: 0.55, feather: 2 / size },
  ];
  const data = new Uint8Array(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const u = (px + 0.5) / size;
      const v = 1 - (py + 0.5) / size;
      let c = 0;
      let a = 0;
      for (const L of layers) {
        let cover = 0;
        for (const [x, y, r] of lobes) {
          const d = Math.hypot(u - (x + L.dx), v - (y + L.dy)) - r * L.k;
          cover = Math.max(cover, Math.min(1, Math.max(0, 0.5 - d / (2 * L.feather))));
        }
        // "over" compositing of an opaque layer with coverage `cover`
        c = L.rgb * cover + c * (1 - cover);
        a = cover + a * (1 - cover);
      }
      const i = (py * size + px) * 4;
      const rgb = a > 0 ? Math.round((c / a) * 255) : 255;
      data[i] = data[i + 1] = data[i + 2] = rgb;
      data[i + 3] = Math.round(a * 255);
    }
  }
  return finish(new THREE.DataTexture(data, size, size, THREE.RGBAFormat));
}

/** Starfall's canvas-drawn puff (blurred lobes), when there is a DOM; null without one. */
export function puffTextureCanvas(size = 128): THREE.Texture | null {
  const doc = (globalThis as { document?: { createElement(tag: string): unknown } }).document;
  if (!doc) return null;
  const c = doc.createElement("canvas") as { width: number; height: number; getContext(k: string): CanvasRenderingContext2D | null };
  c.width = c.height = size;
  const g = c.getContext("2d");
  if (!g) return null;
  const S = size;
  const lobes: Array<[number, number, number]> = [[0.5, 0.56, 0.3], [0.33, 0.6, 0.22], [0.67, 0.6, 0.22], [0.42, 0.42, 0.22], [0.6, 0.44, 0.2]];
  const draw = (fill: string, dx: number, dy: number, k: number) => {
    g.fillStyle = fill;
    for (const [x, y, r] of lobes) {
      g.beginPath();
      g.arc((x + dx) * S, (y + dy) * S, r * k * S, 0, Math.PI * 2);
      g.fill();
    }
  };
  g.filter = "blur(3px)";
  draw("#bdbab5", 0.02, 0.04, 1);
  g.filter = "blur(2px)";
  draw("#ebe7e0", -0.005, -0.01, 0.9);
  draw("#fbfaf6", -0.03, -0.05, 0.55);
  const t = new THREE.CanvasTexture(c as unknown as HTMLCanvasElement);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** The puff: the canvas version with a DOM, the data version without. */
export function puffTexture(): THREE.Texture {
  return puffTextureCanvas() ?? puffTextureData();
}

function finish(t: THREE.DataTexture): THREE.DataTexture {
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}
