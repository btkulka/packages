// Ported from starfall's tools/harvest-parse.test.ts (vitest) with its regressions kept: node:test with a small
// expect() over node:assert. Inputs are partial Civitai records, hence no type checking here.
// @ts-nocheck
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { deriveSettings, mapSampler, modal, parseNegatives, versionStatus } from "./harvest.js";

function expect(actual: unknown) {
  return {
    toEqual: (want: unknown) => assert.deepEqual(actual, want),
    toBe: (want: unknown) => assert.equal(actual, want),
    toBeUndefined: () => assert.equal(actual, undefined),
    toMatchObject: (want: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(want)) assert.deepEqual((actual as Record<string, unknown>)[k], v, k);
    },
  };
}

describe("mapSampler — civitai label → ComfyUI (sampler, scheduler)", () => {
  it("maps DPM++ 2M Karras", () => {
    expect(mapSampler("DPM++ 2M Karras")).toEqual({ sampler: "dpmpp_2m", scheduler: "karras" });
  });
  it("maps DPM++ 2M SDE before plain 2M (longest-match)", () => {
    expect(mapSampler("DPM++ 2M SDE Karras")).toEqual({ sampler: "dpmpp_2m_sde", scheduler: "karras" });
  });
  it("maps Euler a vs Euler distinctly", () => {
    expect(mapSampler("Euler a")).toEqual({ sampler: "euler_ancestral" });
    expect(mapSampler("Euler")).toEqual({ sampler: "euler" });
  });
  it("returns {} for unknown / empty", () => {
    expect(mapSampler("")).toEqual({});
    expect(mapSampler("SomeUnknownSampler")).toEqual({});
    expect(mapSampler(undefined as unknown as string)).toEqual({});
  });
});

describe("modal — most common value", () => {
  it("returns the most frequent, ignoring null/empty", () => {
    expect(modal([5, 5, 7, null, "", 5])).toBe(5);
  });
  it("returns undefined for an all-empty list", () => {
    expect(modal([null, undefined, ""])).toBeUndefined();
  });
});

describe("deriveSettings — image meta first, prose fallback", () => {
  it("takes modal values from example-image meta", () => {
    const version = {
      images: [
        { meta: { sampler: "DPM++ 2M Karras", cfgScale: 5, steps: 28, clipSkip: 2, Size: "832x1216" } },
        { meta: { sampler: "DPM++ 2M Karras", cfgScale: 5, steps: 30 } },
        { meta: { sampler: "Euler a", cfgScale: 7, steps: 28 } },
      ],
    };
    const s = deriveSettings(version, "");
    expect(s).toMatchObject({ sampler: "dpmpp_2m", scheduler: "karras", cfg: 5, steps: 28, clipSkip: 2, width: 832, height: 1216 });
  });

  it("falls back to prose when image meta is stripped (the common civitai case)", () => {
    const guide = "Recommended: CFG 5, 30 steps, sampler DPM++ 2M Karras, clip skip 2.";
    const s = deriveSettings({ images: [] }, guide);
    expect(s).toMatchObject({ cfg: 5, steps: 30, clipSkip: 2, sampler: "dpmpp_2m", scheduler: "karras" });
  });

  it("returns {} when there is no signal at all", () => {
    expect(deriveSettings({ images: [] }, "just a description with no numbers")).toEqual({});
  });

  // ── regressions for settings-parser bugs the harvest audit surfaced ──────────
  it("recognizes synonym labels: Guidance Scale → cfg, singular 'Step N', Sampling Method, Schedule Type", () => {
    const guide = "Guidance Scale: 6\nSteps: 20-30\nSampling Method: Euler A\nSchedule Type: SGM Uniform";
    const s = deriveSettings({ images: [] }, guide);
    expect(s).toMatchObject({ cfg: 6, steps: 20, sampler: "euler_ancestral", scheduler: "sgm_uniform" });
  });
  it("does NOT bleed an adjacent line's number into steps (Birdman bug)", () => {
    // "Guidance Scale: 6\nSteps: 20" must NOT make steps=6
    const s = deriveSettings({ images: [] }, "Guidance Scale: 6\nSteps: 20-30");
    expect(s.steps).toBe(20);
  });
  it("parses singular 'Step 25, cfg 5' (NTR-Mix bug)", () => {
    const s = deriveSettings({ images: [] }, "Step 25, cfg 5");
    expect(s).toMatchObject({ steps: 25, cfg: 5 });
  });
  it("keeps the first number of a range (CFG Scale: 5-7)", () => {
    expect(deriveSettings({ images: [] }, "CFG Scale: 5-7, Steps: 28").cfg).toBe(5);
  });
  it("maps dpmpp_3m_sde_gpu underscore form (PornWorks bug)", () => {
    const s = deriveSettings({ images: [] }, "Sampler: dpmpp_3m_sde_gpu\nScheduler: karras");
    expect(s).toMatchObject({ sampler: "dpmpp_3m_sde", scheduler: "karras" });
  });
});

describe("parseNegatives — recommended-negatives line", () => {
  it("splits a negative-prompt line into tags", () => {
    expect(parseNegatives("Negative prompt: bad hands, blurry, watermark")).toEqual(["bad hands", "blurry", "watermark"]);
  });
  it("handles 'recommended negatives:' phrasing", () => {
    expect(parseNegatives("Recommended negatives: lowres, jpeg artifacts")).toEqual(["lowres", "jpeg artifacts"]);
  });
  it("returns [] when no negative line present", () => {
    expect(parseNegatives("a normal description")).toEqual([]);
    expect(parseNegatives("")).toEqual([]);
  });
  it("drops urls and over-long tokens", () => {
    expect(parseNegatives("negative: ok, https://x.com/y, " + "z".repeat(50))).toEqual(["ok"]);
  });

  // ── regressions for the bugs the harvest audit surfaced ──────────────────────
  it("keeps a weighted group intact (does NOT split on commas inside parens)", () => {
    // was shredded into "(worst quality" / "low quality:1.2)"
    expect(parseNegatives("negative prompt: (worst quality, low quality:1.2), watermark"))
      .toEqual(["(worst quality, low quality:1.2)", "watermark"]);
  });
  it("keeps a 3-item weighted group and the tag after it (the Forest bug)", () => {
    // group has 3 internal tags (6 words) — must NOT be killed by the word-count guard;
    // and the trailing "3d   *This negative prompt works best" must keep "3d", drop the prose.
    const src = "negative: keychain, (worst quality, bad quality, low quality:1.2), bad anatomy, 3d   *This negative prompt works best";
    expect(parseNegatives(src)).toEqual(["keychain", "(worst quality, bad quality, low quality:1.2)", "bad anatomy", "3d"]);
  });
  it("strips a label that leaked into the first tag", () => {
    // the Anima/rapscallion case: "negative prompt: worst quality" / "config:"
    expect(parseNegatives("Negative prompt: worst quality, low quality, config:"))
      .toEqual(["worst quality", "low quality"]);
  });
  it("strips wrapping quotes from tags", () => {
    expect(parseNegatives('negatives: "worst quality", low quality, artist name"'))
      .toEqual(["worst quality", "low quality", "artist name"]);
  });
  it("drops prose that trails real tags (the Great Mosu bug)", () => {
    const src = 'I recommend as negative prompt: speech_bubble, hairclip, hair_ornament, to include Satania, her bat hairclip appears "sometimes", I recommend strength 7, from there go up and try';
    expect(parseNegatives(src)).toEqual(["speech_bubble", "hairclip", "hair_ornament"]);
  });
  it("dedupes repeated tags", () => {
    expect(parseNegatives("negative: blurry, blurry, watermark")).toEqual(["blurry", "watermark"]);
  });
  it("accepts the plural 'Negative Prompts:' label (Nova Cartoon bug)", () => {
    expect(parseNegatives("Negative Prompts: modern, recent, lowres"))
      .toEqual(["modern", "recent", "lowres"]);
  });
  it("accepts a label on its own line with tags on the NEXT line (code-block bug)", () => {
    // WAI / NSFW-IL: "Negative Prompt" heading then the tags on the following line, no colon
    expect(parseNegatives("Negative Prompt\nbad quality, worst quality, sketch, censor"))
      .toEqual(["bad quality", "worst quality", "sketch", "censor"]);
  });
  it("accepts 'Negative Tags' phrasing", () => {
    expect(parseNegatives("Negative Tags (all setting):\nlowres, bad anatomy, watermark"))
      .toEqual(["lowres", "bad anatomy", "watermark"]);
  });
  it("does NOT match a mid-sentence mention of 'negative prompts' (the WAI ['as'] bug)", () => {
    // label must start a line; an in-prose mention must not yield a garbage tag
    expect(parseNegatives("nor overly long negative prompts, as this will reduce quality.")).toEqual([]);
  });
  it("does NOT read 'in negative if you don't want…' as the tag 'if' (the Laz bug)", () => {
    expect(parseNegatives("Put tanlines in negative if you don't want tanlines to show up.")).toEqual([]);
  });
  it("stops a quoted list at its closing quote (the Fairy Toon Tales bug)", () => {
    const src = "Might give multiple panel images, I'd suggest in the negatives \"borderless panels, multiple views, segmented comic\" to fix. Also add \"simple background\" for busy scenes";
    expect(parseNegatives(src)).toEqual(["borderless panels", "multiple views", "segmented comic"]);
  });
  it("does NOT treat 'negatively' as a label (the One Hand Strangling bug)", () => {
    expect(parseNegatives("no need to include “strangling” in the prompts; adding it may negatively affect the output")).toEqual([]);
  });
  it("skips a prose mention and finds the REAL list further down (Nova bug)", () => {
    const src = "Use as few negative prompts as possible.\n\nNegative Prompts: modern, recent, lowres, bad anatomy";
    expect(parseNegatives(src)).toEqual(["modern", "recent", "lowres", "bad anatomy"]);
  });
});

describe("versionStatus — newer version on the same base, Anima port", () => {
  const model = {
    modelVersions: [
      { id: 30, name: "Anima", baseModel: "Anima", publishedAt: "2026-08-07T10:00:00.000Z" },
      { id: 20, name: "v2", baseModel: "Illustrious", publishedAt: "2026-02-01T10:00:00.000Z" },
      { id: 10, name: "v1", baseModel: "Illustrious", publishedAt: "2025-06-25T10:00:00.000Z" },
      { id: 5, name: "pony", baseModel: "Pony", publishedAt: "2026-03-01T10:00:00.000Z" },
    ],
  };
  it("flags the later version on the SAME base and the Anima port", () => {
    const local = { id: 10, baseModel: "Illustrious", publishedAt: "2025-06-25T10:00:00.000Z" };
    expect(versionStatus(local, model)).toEqual({
      versionId: 10,
      publishedAt: "2025-06-25",
      newerVersion: { id: 20, name: "v2", publishedAt: "2026-02-01" },
      animaVersion: { id: 30, name: "Anima", publishedAt: "2026-08-07" },
    });
  });
  it("does not call a later version on ANOTHER base newer", () => {
    const local = { id: 20, baseModel: "Illustrious", publishedAt: "2026-02-01T10:00:00.000Z" };
    const s = versionStatus(local, model);
    expect(s.newerVersion).toBeUndefined();
    expect(s.animaVersion?.id).toBe(30);
  });
  it("reports no Anima port for a file that IS the Anima version", () => {
    const local = { id: 30, baseModel: "Anima", publishedAt: "2026-08-07T10:00:00.000Z" };
    expect(versionStatus(local, model)).toEqual({ versionId: 30, publishedAt: "2026-08-07" });
  });
  it("orders two versions published on the same day by time", () => {
    const m = { modelVersions: [
      { id: 2, name: "b", baseModel: "Anima", publishedAt: "2026-12-02T15:00:00.000Z" },
      { id: 1, name: "a", baseModel: "Anima", publishedAt: "2026-12-02T09:00:00.000Z" },
    ] };
    expect(versionStatus(m.modelVersions[1], m).newerVersion?.id).toBe(2);
    expect(versionStatus(m.modelVersions[0], m).newerVersion).toBeUndefined();
  });
  it("returns only what it knows when the model record is missing", () => {
    expect(versionStatus({ id: 7, baseModel: "Illustrious" }, {})).toEqual({ versionId: 7 });
    expect(versionStatus(undefined, undefined)).toEqual({});
  });
});
