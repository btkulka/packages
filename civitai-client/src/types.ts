// The shapes Civitai's public REST API (v1) answers with, as far as Ben's apps read them. Every field is optional:
// Civitai leaves things out freely, and a record can come from search, /models/:id, /model-versions/:id or by-hash.

export interface CivitaiCreator {
  username?: string;
  image?: string | null;
}

/** An example image's generation settings, as Civitai keeps them (A1111 / ComfyUI style keys). */
export interface ImageMeta {
  prompt?: string;
  negativePrompt?: string;
  sampler?: string;
  cfgScale?: number;
  steps?: number;
  seed?: number;
  clipSkip?: number;
  Size?: string;
  /** Resources the image was made with, read from its PNG info: a LoRA's weight is here. */
  resources?: Array<{ name?: string; type?: string; weight?: number; hash?: string }>;
  /** Resources picked on Civitai's own generator, by version id. */
  civitaiResources?: Array<{ type?: string; weight?: number; modelVersionId?: number; modelVersionName?: string }>;
  [key: string]: unknown;
}

export interface CivitaiImage {
  id?: number;
  url?: string;
  /** A boolean on older records, a level ("None", "Soft", "Mature", "X") on newer ones. */
  nsfw?: string | boolean;
  nsfwLevel?: string | number;
  width?: number;
  height?: number;
  hash?: string;
  meta?: ImageMeta | null;
  modelVersionId?: number;
  [key: string]: unknown;
}

export interface CivitaiFile {
  id?: number;
  name?: string;
  sizeKB?: number;
  /** "Model", "Training Data", "Pruned Model", "VAE", "Config"… */
  type?: string;
  primary?: boolean;
  downloadUrl?: string;
  /** SHA256, AutoV1, AutoV2, AutoV3, CRC32, BLAKE3: upper-case hex as Civitai sends it. */
  hashes?: Record<string, string | undefined>;
  metadata?: { fp?: string; size?: string; format?: string };
  [key: string]: unknown;
}

export interface CivitaiModelVersion {
  id: number;
  modelId?: number;
  name?: string;
  baseModel?: string;
  description?: string | null;
  trainedWords?: string[];
  files?: CivitaiFile[];
  images?: CivitaiImage[];
  downloadUrl?: string;
  publishedAt?: string;
  createdAt?: string;
  /** "Download" when the file can be downloaded; "Generation" and the like when it's usable on the site only. */
  usageControl?: string;
  /** On /model-versions/:id and by-hash: the parent model, in brief. */
  model?: { name?: string; type?: string; nsfw?: boolean; poi?: boolean };
  [key: string]: unknown;
}

export interface CivitaiModel {
  id: number;
  name?: string;
  /** The model's description: HTML, usually where the creator's prompting guide is. */
  description?: string | null;
  type?: string;
  nsfw?: boolean;
  tags?: string[];
  creator?: CivitaiCreator;
  modelVersions?: CivitaiModelVersion[];
  [key: string]: unknown;
}

export interface CivitaiArticle {
  id?: number;
  title?: string;
  content?: string;
  description?: string;
  nsfw?: boolean;
  tags?: Array<{ name?: string }>;
  user?: { username?: string };
  publishedAt?: string;
  stats?: Record<string, number>;
  coverImage?: { url?: string };
  [key: string]: unknown;
}

/** A page of a list endpoint. */
export interface CivitaiPage<T> {
  items: T[];
  metadata?: { totalItems?: number; currentPage?: number; pageSize?: number; totalPages?: number; nextCursor?: string; nextPage?: string };
}

/** Civitai's model types (the `types` filter). */
export type CivitaiModelType =
  | "Checkpoint"
  | "TextualInversion"
  | "Hypernetwork"
  | "AestheticGradient"
  | "LORA"
  | "LoCon"
  | "DoRA"
  | "Controlnet"
  | "Upscaler"
  | "MotionModule"
  | "VAE"
  | "Poses"
  | "Wildcards"
  | "Workflows"
  | "Other"
  | (string & {});

/** GET /models filters. Arrays are sent as repeated parameters. */
export interface ModelSearchParams {
  query?: string;
  types?: CivitaiModelType | CivitaiModelType[];
  baseModels?: string | string[];
  tag?: string;
  username?: string;
  /** "Highest Rated", "Most Downloaded", "Newest"… */
  sort?: string;
  /** "AllTime", "Year", "Month", "Week", "Day". */
  period?: string;
  /** 1 to 100 (Civitai's cap). Default Civitai's own (100). */
  limit?: number;
  page?: number;
  cursor?: string;
  nsfw?: boolean;
  /** Only the token owner's favorites (needs a token). */
  favorites?: boolean;
  /** Any other filter Civitai takes. */
  [key: string]: string | number | boolean | string[] | undefined;
}

/** GET /images filters. */
export interface ImageSearchParams {
  modelId?: number;
  modelVersionId?: number;
  username?: string;
  postId?: number;
  /** 0 to 200. */
  limit?: number;
  /** "Most Reactions", "Most Comments", "Newest". */
  sort?: string;
  period?: string;
  /** "None", "Soft", "Mature", "X", or true / false. */
  nsfw?: string | boolean;
  cursor?: string;
  [key: string]: string | number | boolean | undefined;
}

export interface ArticleSearchParams {
  query?: string;
  limit?: number;
  sort?: string;
  period?: string;
  [key: string]: string | number | boolean | undefined;
}
