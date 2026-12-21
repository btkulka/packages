// Voice mode's orb: a glass sphere with smoke in it, a WebGL fragment shader of
// soft, domain-warped noise drifting by itself. Sound doesn't turn it: it runs
// through the smoke as ripples from the middle, pushing it aside and letting it
// settle (Smoke.frame's push and wave); the glass itself stays put. voice.tsx's Orb drives it each frame, and falls back to the CSS orb
// where WebGL isn't there.

const VERTEX = `
attribute vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`;

const FRAGMENT = `
precision highp float;
uniform vec2 u_res;
uniform float u_time;
uniform float u_level;
uniform float u_push;
uniform float u_wave;
uniform vec3 u_color;
uniform vec3 u_tint;
uniform float u_tintAmt;
uniform float u_gray;
uniform float u_dim;

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = m * p; a *= 0.5; }
  return v;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / (0.5 * min(u_res.x, u_res.y));
  float r = length(uv);
  // The glass: a firm sphere that never changes shape; only the smoke in it moves with the sound.
  float R = 0.6;
  vec2 s = uv / R;
  float rr = clamp(length(s), 0.0, 1.0);
  // Seen through curved glass: the middle bulges toward you, the edge bends away.
  vec2 p = s / (0.55 + 0.45 * sqrt(1.0 - rr * rr));

  // The smoke: slow, soft noise warped by noise. Sound runs through it as ripples out from the middle, and
  // breathes on it a little, pushing it aside without turning it.
  float t = u_time;
  vec2 away = rr > 0.001 ? s / rr : vec2(0.0);
  float ripple = sin(rr * 11.0 - u_wave) * (0.55 + 0.45 * noise(p * 2.0 + t * 0.3));
  p += away * ripple * u_push * 0.14 * (1.0 - 0.6 * rr);
  p += (vec2(noise(p * 1.7 + vec2(t * 0.5, 0.0)), noise(p * 1.7 + vec2(7.3, t * 0.5))) - 0.5) * u_push * 0.28;
  float warp = 1.5;
  vec2 q = vec2(fbm(p * 0.9 + vec2(0.0, t * 0.11)), fbm(p * 0.9 + vec2(5.2, 1.3) - t * 0.09));
  vec2 w = vec2(fbm(p * 0.9 + warp * q + vec2(1.7, 9.2) + t * 0.07), fbm(p * 0.9 + warp * q + vec2(8.3, 2.8) - t * 0.07));
  float d = fbm(p * 0.9 + 2.2 * w);
  // Thin, glowing wisps that thin out toward the glass.
  // Gathered in the middle, thinning out toward the glass, with a faint haze around the wisps.
  float dc = d + 0.22 * (1.0 - rr) - 0.08;
  float wisp = smoothstep(0.3, 0.85, dc) * (1.0 - smoothstep(0.55, 0.95, rr));
  float haze = smoothstep(0.15, 0.7, dc) * (1.0 - smoothstep(0.4, 1.0, rr));
  float shine = smoothstep(0.6, 0.95, dc);
  vec3 smoke = mix(u_color, vec3(1.0, 0.93, 0.88), 0.2 + 0.45 * shine);
  // A running job's colour, in streaks of its own through the smoke.
  float streak = smoothstep(0.38, 0.72, fbm(p * 1.3 + vec2(11.0, 3.0) + t * 0.05));
  smoke = mix(smoke, mix(u_tint, vec3(1.0), 0.25 * shine), u_tintAmt * streak);

  // Inside the glass: dark, tinted, the smoke glowing in it, brighter while there's sound.
  vec3 col = vec3(0.018, 0.016, 0.02) + u_color * 0.06;
  col += smoke * wisp * (1.15 + 0.3 * u_level) + u_color * haze * (0.16 + 0.06 * u_level);
  // Light caught at the bottom, and the rim (glass is brighter where you see through more of it).
  col += u_color * 0.22 * smoothstep(0.55, 1.0, rr) * smoothstep(0.1, -0.9, s.y) * (0.7 + 0.5 * u_level);
  col += mix(u_color, vec3(1.0), 0.6) * 0.28 * pow(rr, 6.0);
  // The window's reflection at the top left: a soft wide one and a small bright one.
  float soft = 1.0 - smoothstep(0.0, 0.34, length((s - vec2(-0.34, 0.42)) * vec2(1.0, 1.8)));
  float spot = 1.0 - smoothstep(0.0, 0.07, length(s - vec2(-0.4, 0.5)));
  col += vec3(1.0) * (0.13 * soft + 0.55 * spot);

  float inside = 1.0 - smoothstep(R - 0.006, R + 0.006, r);
  // A faint halo, rising with the sound, gone before the canvas's edge.
  float glow = exp(-max(r - R, 0.0) * 12.0) * (0.06 + 0.22 * u_level) * (1.0 - inside) * smoothstep(1.0, 0.8, r);
  vec3 outc = col * inside + u_color * glow;
  float alpha = inside + glow * 0.9;
  float lum = dot(outc, vec3(0.299, 0.587, 0.114));
  outc = mix(outc, vec3(lum), u_gray) * u_dim;
  gl_FragColor = vec4(outc, alpha * u_dim);
}
`;

/** How the orb's feeling: it moves differently for each. */
export type SmokeMood = "starting" | "listening" | "hearing" | "thinking" | "speaking" | "muted";

/** A CSS colour as 0–1 RGB (anything a canvas can paint), else Claude's. */
function rgbOf(css: string): [number, number, number] {
  try {
    const c = document.createElement("canvas");
    c.width = c.height = 1;
    const g = c.getContext("2d");
    if (g && css) {
      g.fillStyle = "#d97757";
      g.fillStyle = css;
      g.fillRect(0, 0, 1, 1);
      const [r, gr, b] = g.getImageData(0, 0, 1, 1).data;
      return [r / 255, gr / 255, b / 255];
    }
  } catch {
    /* Claude's, then */
  }
  return [0xd9 / 255, 0x77 / 255, 0x57 / 255];
}

/** The smoke on a canvas. create() is undefined where WebGL isn't. */
export class Smoke {
  private time = 0;
  private rate = 0.16;
  private wave = 0;
  private level = 0;
  private push = 0;
  private gray = 0;
  private dim = 1;
  private last = 0;
  private color: [number, number, number];
  private tint: [number, number, number] = [1, 1, 1];
  private tintOf?: string;
  private tintAmt = 0;
  private readonly calm = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

  private constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly gl: WebGLRenderingContext,
    private readonly u: Record<string, WebGLUniformLocation | null>,
  ) {
    this.color = rgbOf(getComputedStyle(canvas).getPropertyValue("--ck-claude").trim());
  }

  static create(canvas: HTMLCanvasElement): Smoke | undefined {
    const gl = canvas.getContext("webgl", { premultipliedAlpha: true, alpha: true, antialias: false });
    if (!gl) return undefined;
    const shader = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : undefined;
    };
    const vs = shader(gl.VERTEX_SHADER, VERTEX);
    const fs = shader(gl.FRAGMENT_SHADER, FRAGMENT);
    if (!vs || !fs) return undefined;
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return undefined;
    gl.useProgram(prog);
    // One triangle over the whole canvas.
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(prog, "a_pos");
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    const u = Object.fromEntries(["u_res", "u_time", "u_level", "u_push", "u_wave", "u_color", "u_tint", "u_tintAmt", "u_gray", "u_dim"].map((n) => [n, gl.getUniformLocation(prog, n)]));
    return new Smoke(canvas, gl, u);
  }

  /**
   * One frame: `raw` is how loud it is now (an rms, 0–1), or undefined for a voice that can't be measured (it's
   * made up); `tint`, a running job's colour (any CSS colour). Everything eases toward where the sound says, quicker up than down, so nothing jumps.
   */
  frame(raw: number | undefined, mood: SmokeMood, now: number, tint?: string) {
    const dt = Math.min(0.05, this.last ? (now - this.last) / 1000 : 0.016);
    this.last = now;
    // Speech sits around 0.02 to 0.2: a curve so quiet talk still shows.
    const v = raw === undefined ? (mood === "speaking" ? 0.3 + 0.25 * Math.abs(Math.sin(now / 230) * Math.sin(now / 530)) : 0) : Math.min(1, Math.sqrt(raw * 6));
    const ease = (from: number, to: number, up: number, down: number) => from + (to - from) * (1 - Math.exp(-dt / (to > from ? up : down)));
    this.level = ease(this.level, v, 0.1, 0.4);
    this.push = ease(this.push, v, 0.15, 0.7);
    // The smoke drifts on its own, a little quicker while Claude thinks, easing between the two.
    this.rate = ease(this.rate, mood === "thinking" ? 0.42 : 0.16, 0.8, 0.8);
    const pace = this.calm ? 0.3 : 1;
    this.time += dt * pace * this.rate;
    // The ripples run outward steadily; the sound only says how strong they are.
    this.wave += dt * pace * 4.5;
    const gray = mood === "muted" ? 0.85 : 0;
    const dim = mood === "starting" ? 0.55 : mood === "muted" ? 0.75 : 1;
    this.gray += (gray - this.gray) * Math.min(1, dt * 6);
    // A job's colour fades in through the smoke while it runs, and out after.
    if (tint && tint !== this.tintOf) {
      this.tintOf = tint;
      this.tint = rgbOf(tint);
    }
    this.tintAmt = ease(this.tintAmt, tint ? 0.55 : 0, 1.2, 1.2);
    this.dim += (dim - this.dim) * Math.min(1, dt * 6);

    const { canvas, gl, u } = this;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
    gl.uniform2f(u.u_res, w, h);
    gl.uniform1f(u.u_time, this.time);
    gl.uniform1f(u.u_level, this.level);
    gl.uniform1f(u.u_push, this.calm ? this.push * 0.4 : this.push);
    gl.uniform1f(u.u_wave, this.wave);
    gl.uniform3f(u.u_color, ...this.color);
    gl.uniform3f(u.u_tint, ...this.tint);
    gl.uniform1f(u.u_tintAmt, this.tintAmt);
    gl.uniform1f(u.u_gray, this.gray);
    gl.uniform1f(u.u_dim, this.dim);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Lets the GPU's context go. */
  dispose() {
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
