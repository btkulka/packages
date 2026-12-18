// Key, BPM and remixer: the three fields a DJ library lives on.
//
// readTags(file).fields already reads them from every container, with the legacy TXXX
// frames (INITIALKEY, BPM, REMIXER) as fallbacks. readDjTags does the same for a
// music-metadata result, for apps that parse with that library: the standard frames
// (TKEY / TBPM / TPE4 as common.key / bpm / remixer), then the TXXX frames an old ffmpeg
// write produced (it passed initialkey= / bpm= / remixer=, which ffmpeg has no ID3
// mapping for). Typed structurally, so this package does not depend on music-metadata.

import type { ReadFields } from "./types.js";

export interface DjTags {
  key: string;
  bpm: string;
  remixer: string;
}

/** The parts of music-metadata's IAudioMetadata this reads. */
export interface MetadataLike {
  common: object;
  native?: Record<string, Array<{ id: string; value: unknown }>>;
}

const LEGACY_TXXX: Record<keyof DjTags, string> = { key: "initialkey", bpm: "bpm", remixer: "remixer" };

function legacyTxxx(meta: MetadataLike): Map<string, string> {
  const out = new Map<string, string>();
  for (const [format, tags] of Object.entries(meta.native || {})) {
    if (!format.startsWith("ID3v2")) continue;
    for (const tag of tags) {
      // music-metadata reports a user frame as id "TXXX:<description>"; older shapes
      // carried { description, text }. Take both.
      let description: string | undefined;
      let text: unknown;
      if (tag.id.startsWith("TXXX:")) {
        description = tag.id.slice(5);
        text = tag.value;
      } else if (tag.id === "TXXX") {
        const v = tag.value as { description?: string; text?: unknown } | null;
        description = v?.description;
        text = v?.text;
      }
      if (Array.isArray(text)) text = text[0];
      if (description && text != null && text !== "") out.set(description.toLowerCase(), String(text));
    }
  }
  return out;
}

function first(value: unknown): string {
  const v = Array.isArray(value) ? value[0] : value;
  return v == null || v === "" ? "" : String(v);
}

/** Key / BPM / remixer from a music-metadata result, legacy TXXX frames as fallback. */
export function readDjTags(meta: MetadataLike): DjTags {
  const common = meta.common as Record<string, unknown>;
  let legacy: Map<string, string> | null = null;
  const pick = (field: keyof DjTags): string => {
    const standard = first(common[field]);
    if (standard) return standard;
    legacy ??= legacyTxxx(meta);
    return legacy.get(LEGACY_TXXX[field]) || "";
  };
  return { key: pick("key"), bpm: pick("bpm"), remixer: pick("remixer") };
}

/** The same three, as strings, from readTags' fields. */
export function djTagsFromFields(fields: Pick<ReadFields, "key" | "bpm" | "remixer">): DjTags {
  return { key: fields.key || "", bpm: fields.bpm == null ? "" : String(fields.bpm), remixer: fields.remixer || "" };
}
