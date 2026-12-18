// Harvesting what a creator published about using a model: the recommended LoRA strength (stated in the
// description, or the weights the example images were made with), sampling settings (example-image meta first, the
// description's prose as the fallback), recommended negatives, and where a local version sits among the model's
// versions. Pure functions over Civitai records: no requests here (strength.ts fetches). From starfall's
// tools/harvest-parse.mjs and server/loraConfig.ts parseRecommendedWeight, with their audit fixes kept.

import type { CivitaiFile, CivitaiImage, CivitaiModel, CivitaiModelVersion, ImageMeta } from "./types.js";

// ─── Text ──────────────────────────────────────────────────────────────────

/** Civitai's HTML description as readable text: breaks and list items kept as lines, tags and common entities gone. */
export function htmlToText(html: string | null | undefined): string {
  if (!html) return "";
  return html
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6])>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&[a-z]+;/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ─── Strength ──────────────────────────────────────────────────────────────

/**
 * A recommended LoRA strength stated in prose ("strength 0.6-0.9", "weight: 0.8", "weight around 7"), or null when
 * none is stated. A range gives its middle; a 0-10 figure above 2 is read as tenths. Run it on text, not HTML
 * (`htmlToText` first).
 */
export function parseRecommendedWeight(text: string | null | undefined): number | null {
  if (!text) return null;
  let m = text.match(/(?:strength|weight)[^\d\n]{0,12}(\d\.\d{1,2})\s*(?:[-–to]+\s*(\d\.\d{1,2}))?/i);
  if (m) {
    const a = parseFloat(m[1]!);
    const b = m[2] ? parseFloat(m[2]) : a;
    return Math.round(((a + b) / 2) * 100) / 100;
  }
  m = text.match(/(?:strength|weight)[^\d\n]{0,12}(\d{1,2})\s*(?:[-–to]+\s*(\d{1,2}))?/i);
  if (m) {
    const a = parseInt(m[1]!, 10);
    const b = m[2] ? parseInt(m[2], 10) : a;
    const mid = (a + b) / 2;
    return mid > 2 ? Math.round((mid / 10) * 100) / 100 : Math.round(mid * 100) / 100;
  }
  return null;
}

/** How to recognise one LoRA among an image's resources. Any one match is enough. */
export interface LoraTarget {
  /** Its Civitai version id (matches `civitaiResources[].modelVersionId`). */
  versionId?: number | null;
  /** Hashes of its file in any of Civitai's forms (SHA256, AutoV2 = the first 10 hex of SHA256…). */
  hashes?: Array<string | null | undefined>;
  /** Names it goes by in prompts and PNG info (the file name without extension, say). Compared without case. */
  names?: Array<string | null | undefined>;
}

/** The target for a version's model file: its id, the file's hashes, and its file name stem. */
export function loraTargetOf(version: CivitaiModelVersion, file?: CivitaiFile | null): LoraTarget {
  const f = file ?? version.files?.find((x) => x.primary) ?? version.files?.[0];
  const hashes = Object.values(f?.hashes ?? {});
  const sha = f?.hashes?.SHA256;
  if (sha) hashes.push(sha.slice(0, 10)); // AutoV2
  const stem = f?.name?.replace(/\.[a-z0-9]+$/i, "");
  return { versionId: version.id, hashes, names: [stem] };
}

const norm = (s: string) => s.trim().toLowerCase();
const finiteWeight = (w: unknown): number | null => (typeof w === "number" && Number.isFinite(w) && w !== 0 && Math.abs(w) <= 5 ? w : null);

/**
 * The weights `target` was used at in one image's generation settings: from `civitaiResources` (by version id),
 * `resources` (by hash or name) and `<lora:name:weight>` in the prompt (by name). Usually one number, or none.
 */
export function loraWeightsInMeta(meta: ImageMeta | null | undefined, target: LoraTarget): number[] {
  if (!meta) return [];
  const hashes = new Set((target.hashes ?? []).filter((h): h is string => !!h).map(norm));
  const names = new Set((target.names ?? []).filter((n): n is string => !!n).map(norm));
  const out: number[] = [];
  for (const r of meta.civitaiResources ?? []) {
    if (target.versionId != null && r.modelVersionId === target.versionId) {
      const w = finiteWeight(r.weight);
      if (w !== null) out.push(w);
    }
  }
  if (out.length) return out;
  for (const r of meta.resources ?? []) {
    if (r.type && !/^(lora|locon|lycoris|dora)$/i.test(r.type)) continue;
    const byHash = r.hash && [...hashes].some((h) => h.startsWith(norm(r.hash!)) || norm(r.hash!).startsWith(h));
    const byName = r.name && names.has(norm(r.name));
    if (byHash || byName) {
      const w = finiteWeight(r.weight);
      if (w !== null) out.push(w);
    }
  }
  if (out.length) return out;
  if (names.size && typeof meta.prompt === "string") {
    for (const m of meta.prompt.matchAll(/<(?:lora|lyco):([^:>]+):(-?\d+(?:\.\d+)?)(?::[^>]*)?>/gi)) {
      if (names.has(norm(m[1]!))) {
        const w = finiteWeight(parseFloat(m[2]!));
        if (w !== null) out.push(w);
      }
    }
  }
  return out;
}

/** The weights `target` was used at across example images, one or more per image that names it. */
export function loraWeightsInImages(images: CivitaiImage[] | undefined, target: LoraTarget): number[] {
  return (images ?? []).flatMap((img) => loraWeightsInMeta(img.meta, target));
}

/** The middle value (the mean of the two middle ones for an even count), or null for none. */
export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export interface StrengthHarvest {
  /** The strength to record: the description's when it states one, else the example images' median, else null. */
  weight: number | null;
  /** Where `weight` came from. */
  source: "description" | "images" | null;
  /** What the description states (model description and version description, the version's first). */
  fromDescription: number | null;
  /** The example images' median, when at least `minImages` of them named the LoRA. */
  fromImages: number | null;
  /** Every weight found in the images. */
  imageWeights: number[];
  /** Lowest and highest image weight, when there were any. */
  imageRange: [number, number] | null;
}

export interface StrengthOptions {
  /** Images that have to name the LoRA before their median counts. Default 3. */
  minImages?: number;
  /** "description" (default: the creator's stated value wins) or "images". */
  prefer?: "description" | "images";
}

/**
 * The recommended strength for a LoRA version from its records: `version` (by-hash or /model-versions/:id, whose
 * `images` carry meta), the `model` record (description), and any more `images` (GET /images?modelVersionId=).
 * Nothing is invented: with no stated value and too few images, `weight` is null.
 */
export function harvestStrength(
  input: { version: CivitaiModelVersion; model?: CivitaiModel | null; images?: CivitaiImage[]; target?: LoraTarget },
  opts: StrengthOptions = {},
): StrengthHarvest {
  const { version, model } = input;
  const thisVersion = model?.modelVersions?.find((v) => v.id === version.id);
  const versionText = htmlToText(version.description ?? thisVersion?.description ?? "");
  // The version's own text first; the shared model description (what starfall's harvest-lora-strengths read) only
  // when the version states nothing.
  const fromDescription = parseRecommendedWeight(versionText) ?? parseRecommendedWeight(htmlToText(model?.description ?? ""));
  const target = input.target ?? loraTargetOf(version);
  const seen = new Set<unknown>();
  const images = [...(version.images ?? []), ...(input.images ?? [])].filter((i) => {
    const key = i.id ?? i.url ?? i;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const imageWeights = loraWeightsInImages(images, target);
  const imageCount = images.filter((i) => loraWeightsInMeta(i.meta, target).length > 0).length;
  const med = imageCount >= (opts.minImages ?? 3) ? median(imageWeights) : null;
  const fromImages = med === null ? null : Math.round(med * 100) / 100;
  const imageRange: [number, number] | null = imageWeights.length ? [Math.min(...imageWeights), Math.max(...imageWeights)] : null;
  const order = opts.prefer === "images" ? (["images", "description"] as const) : (["description", "images"] as const);
  for (const s of order) {
    const w = s === "description" ? fromDescription : fromImages;
    if (w !== null) return { weight: w, source: s, fromDescription, fromImages, imageWeights, imageRange };
  }
  return { weight: null, source: null, fromDescription, fromImages, imageWeights, imageRange };
}

// ─── Sampling settings ─────────────────────────────────────────────────────

export interface SamplerPick {
  sampler?: string;
  scheduler?: string;
}

/** A Civitai sampler label ("DPM++ 2M Karras", "Euler a") as ComfyUI's sampler_name and scheduler. {} when unknown. */
export function mapSampler(raw: unknown): SamplerPick {
  if (!raw || typeof raw !== "string") return {};
  const s = raw.toLowerCase();
  const scheduler = /karras/.test(s)
    ? "karras"
    : /exponential/.test(s)
      ? "exponential"
      : /sgm.?uniform/.test(s)
        ? "sgm_uniform"
        : /(simple|normal)/.test(s)
          ? "normal"
          : undefined;
  let sampler: string | undefined;
  if (/dpm\+\+ ?2m ?sde/.test(s) || /dpmpp.?2m.?sde/.test(s)) sampler = "dpmpp_2m_sde";
  else if (/dpm\+\+ ?2m/.test(s) || /dpmpp.?2m/.test(s)) sampler = "dpmpp_2m";
  else if (/dpm\+\+ ?3m ?sde/.test(s) || /dpmpp.?3m.?sde/.test(s)) sampler = "dpmpp_3m_sde";
  else if (/dpm\+\+ ?sde/.test(s) || /dpmpp.?sde/.test(s)) sampler = "dpmpp_sde";
  else if (/euler ?a/.test(s) || /euler_ancestral/.test(s)) sampler = "euler_ancestral";
  else if (/\beuler\b/.test(s)) sampler = "euler";
  else if (/\bddim\b/.test(s)) sampler = "ddim";
  else if (/\buni ?pc\b/.test(s) || /unipc/.test(s)) sampler = "uni_pc";
  else if (/heun/.test(s)) sampler = "heun";
  else if (/lms/.test(s)) sampler = "lms";
  const out: SamplerPick = {};
  if (sampler) out.sampler = sampler;
  if (scheduler) out.scheduler = scheduler;
  return out;
}

/** The most common value, ignoring null, undefined and "". Undefined for none. */
export function modal<T>(values: Array<T | null | undefined>): T | undefined {
  const counts = new Map<T, number>();
  for (const v of values) {
    if (v == null || (v as unknown) === "") continue;
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  let best: T | undefined;
  let bestN = 0;
  for (const [v, n] of counts) if (n > bestN) {
    best = v;
    bestN = n;
  }
  return best;
}

export interface RecommendedSettings {
  cfg?: number;
  steps?: number;
  sampler?: string;
  scheduler?: string;
  clipSkip?: number;
  width?: number;
  height?: number;
}

const num = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/**
 * Sampling settings for a version: the modal value of each across its example images' meta first, then the prose
 * (`descText`) for whatever the images didn't give. Prose matching takes synonyms (Guidance Scale, Sampling Method,
 * Schedule Type), never reads a number across a line break, and keeps the first number of a range. Fields with no
 * signal are left out.
 */
export function deriveSettings(version: { images?: CivitaiImage[] } | null | undefined, descText?: string): RecommendedSettings {
  const out: RecommendedSettings = {};
  const metas = (version?.images ?? []).map((i) => i.meta).filter((m): m is ImageMeta => !!m);
  const cfg = modal(metas.map((m) => m.cfgScale).filter(num));
  const steps = modal(metas.map((m) => m.steps).filter(num));
  const clipSkip = modal(metas.map((m) => m.clipSkip).filter(num));
  const samplerRaw = modal(metas.map((m) => m.sampler).filter(Boolean));
  const sizeRaw = modal(metas.map((m) => m.Size).filter(Boolean));
  if (num(cfg)) out.cfg = cfg;
  if (num(steps)) out.steps = steps;
  if (num(clipSkip)) out.clipSkip = clipSkip;
  Object.assign(out, mapSampler(samplerRaw));
  if (typeof sizeRaw === "string" && /^\d+x\d+$/.test(sizeRaw)) {
    const [w, h] = sizeRaw.split("x").map(Number);
    out.width = w;
    out.height = h;
  }
  const t = descText ?? "";
  if (out.cfg == null) {
    const m = t.match(/(?:cfg(?:\s*scale)?|guidance\s*scale)[^\S\n]*[:=]?[^\S\n]*(\d{1,2}(?:\.\d)?)/i);
    if (m) out.cfg = parseFloat(m[1]!);
  }
  if (out.steps == null) {
    const m = t.match(/(\d{1,3})[^\S\n]*steps?\b/i) || t.match(/steps?[^\S\n]*[:=]?[^\S\n]*(\d{1,3})/i);
    if (m) out.steps = parseInt(m[1]!, 10);
  }
  if (out.clipSkip == null) {
    const m = t.match(/clip[^\S\n]*skip[^\S\n]*[:=]?[^\S\n]*(\d)/i);
    if (m) out.clipSkip = parseInt(m[1]!, 10);
  }
  if (!out.sampler) {
    const m = t.match(/(?:sampler|sampling\s*method)[^\S\n]*[:=]?[^\S\n]*([a-z0-9+_][a-z0-9+ _-]{2,23})/i);
    if (m) Object.assign(out, mapSampler(m[1]));
  }
  if (!out.scheduler) {
    const m = t.match(/(?:scheduler|schedule\s*type)[^\S\n]*[:=]?[^\S\n]*([a-z0-9+ _-]{3,20})/i);
    if (m) {
      const sched = mapSampler(m[1]).scheduler;
      if (sched) out.scheduler = sched;
    }
  }
  return out;
}

// ─── Negatives ─────────────────────────────────────────────────────────────

const PROSE_WORDS =
  /\b(i|if|you|we|the|a|an|my|your|her|his|their|it|is|are|was|were|recommend|recommended|appears|appear|include|including|from|there|here|go|going|try|trying|sometimes|usually|often|maybe|use|using|because|so|then|when|will|would|can|could|should|leave|leaves|left|that|this|these|those|with|without|for|and|or|but|to)\b/i;

/**
 * The recommended negatives a description states ("Negative prompt: bad hands, (worst quality, low quality:1.2)"):
 * every "negative [prompt/tags]" label is tried and the first giving two or more tags wins. Weighted groups keep
 * their commas, labels and quotes are stripped, prose is dropped. At most 24 tags, lower case.
 */
export function parseNegatives(descText: string | null | undefined): string[] {
  if (!descText) return [];
  const label =
    /(?:recommended[^\S\n]*)?negatives?(?![a-z])(?:[^\S\n]*(?:prompts?|tags?))?[^\S\n]*(?:\([^)\n]{0,30}\))?[^\S\n]*[:：]?[^\S\n]*\n?[^\S\n]*([^\n]+)/gi;
  let best: string[] = [];
  for (const m of descText.matchAll(label)) {
    const quoted = m[1]!.trim().match(/^["“]([^"”]*,[^"”]*)["”]/);
    const tags = extractTags(quoted ? quoted[1]! : m[1]!);
    if (tags.length >= 2) return tags;
    if (tags.length > best.length) best = tags;
  }
  return best.length === 1 && /^(as|is|the|a|to|of|in|on|or|and)$/.test(best[0]!) ? [] : best;
}

function extractTags(line: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of line) {
    if (ch === "(") {
      depth++;
      cur += ch;
    } else if (ch === ")") {
      depth = Math.max(0, depth - 1);
      cur += ch;
    } else if ((ch === "," || ch === "，") && depth === 0) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur) parts.push(cur);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of parts) {
    let s = raw.trim().replace(/^["'“”]+|["'“”]+$/g, "").trim();
    s = s.replace(/^(?:negatives?(?:\s*prompt)?|recommended\s*negatives?|config|prompt)\s*[:：]\s*/i, "").trim();
    const group = s.match(/^\(([^)]*)\)$/);
    if (group) {
      const inner = group[1]!.split(/[,，]/).map((x) => x.trim());
      if (inner.length && inner.every((x) => isTagShaped(x))) addTag(s, seen, out);
      if (out.length >= 24) break;
      continue;
    }
    const tag = leadingTag(s);
    if (tag) addTag(tag, seen, out);
    if (out.length >= 24) break;
  }
  return out;
}

function isTagShaped(s: string): boolean {
  const lower = s.trim().toLowerCase().replace(/[":]+$/g, "").replace(/:\d(?:\.\d+)?$/, "");
  if (!lower || lower.length > 40 || /^https?:/.test(lower)) return false;
  const words = lower.replace(/[(){}:.\d]/g, " ").split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 4) return false;
  return !PROSE_WORDS.test(lower);
}

function leadingTag(s: string): string {
  const t = s.trim();
  if (isTagShaped(t)) return t.toLowerCase();
  const words = t.split(/\s+/);
  for (let n = words.length - 1; n >= 1; n--) {
    const head = words.slice(0, n).join(" ");
    if (isTagShaped(head)) return head.toLowerCase();
  }
  return "";
}

function addTag(s: string, seen: Set<string>, out: string[]): void {
  const lower = s.trim().toLowerCase();
  if (!lower || seen.has(lower)) return;
  seen.add(lower);
  out.push(lower);
}

// ─── Versions ──────────────────────────────────────────────────────────────

export interface VersionBrief {
  id: number;
  name: string;
  /** YYYY-MM-DD. */
  publishedAt: string;
}

export interface VersionStatus {
  versionId?: number;
  publishedAt?: string;
  /** The latest later version on the same base model. */
  newerVersion?: VersionBrief;
  /** The model's latest version for `portBase` (default "Anima"), when this one is on another base. */
  animaVersion?: VersionBrief;
}

/**
 * Where a local file's version sits among its model's versions: a later one on the same base model, and a port to
 * `portBase` (Anima by default: the Illustrious → Anima ports). Dates are YYYY-MM-DD; absent fields mean no signal.
 */
export function versionStatus(version: CivitaiModelVersion | null | undefined, model: CivitaiModel | null | undefined, portBase = "Anima"): VersionStatus {
  const when = (v: CivitaiModelVersion | null | undefined) => String(v?.publishedAt ?? v?.createdAt ?? "");
  const brief = (v: CivitaiModelVersion): VersionBrief => ({ id: v.id, name: v.name ?? "", publishedAt: when(v).slice(0, 10) });
  const latest = (list: CivitaiModelVersion[]) => list.reduce<CivitaiModelVersion | null>((a, b) => (a && when(a) >= when(b) ? a : b), null);
  const out: VersionStatus = {};
  if (version?.id != null) out.versionId = version.id;
  const mine = when(version);
  if (mine) out.publishedAt = mine.slice(0, 10);
  const base = version?.baseModel ?? "";
  const others = (model?.modelVersions ?? []).filter((v) => v.id !== version?.id);
  const newer = latest(others.filter((v) => v.baseModel === base && mine && when(v) > mine));
  if (newer) out.newerVersion = brief(newer);
  if (base !== portBase) {
    const port = latest(others.filter((v) => v.baseModel === portBase));
    if (port) out.animaVersion = brief(port);
  }
  return out;
}

/**
 * The prose to read settings from (starfall's cross-version fix): the version's own description, else the model's
 * when it has a single version; for a multi-version model with no version text, "" (image meta still counts).
 */
export function settingsProse(version: CivitaiModelVersion, model: CivitaiModel | null | undefined): string {
  const thisVersion = model?.modelVersions?.find((v) => v.id === version.id);
  const versionDesc = htmlToText(thisVersion?.description ?? version.description ?? "");
  if (versionDesc) return versionDesc;
  return (model?.modelVersions?.length ?? 0) > 1 ? "" : htmlToText(model?.description ?? "");
}
