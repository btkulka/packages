/** One thing a file says about itself, in whatever container it sat. */
export interface TagEntry {
  /** Container-prefixed key: `id3:TBPM`, `id3:TXXX:INITIALKEY`, `vc:BPM`, `mp4:tmpo`, `info:INAM`, `bext:…`, `acid:tempo`, `aiff:NAME`… */
  key: string;
  label: string;
  value: string;
}

/** An embedded picture as reported by readTags (no bytes; see readPicture for those). */
export interface TagPicture {
  mime: string;
  bytes: number;
  width: number | null;
  height: number | null;
  /** ID3/FLAC picture type: 3 is the front cover. */
  type: number;
}

/** A picture to embed when writing. */
export interface Picture {
  mime: string;
  data: Buffer;
  width?: number | null;
  height?: number | null;
}

/** The flat fields read out of every container, in order of preference. */
export interface ReadFields {
  title: string;
  version: string;
  artist: string;
  album_artist: string;
  album: string;
  remixer: string;
  original_artist: string;
  genre: string;
  bpm: number | null;
  key: string;
  isrc: string;
  writers: string;
  producers: string;
  publisher: string;
  date: string;
  year: string;
  track_number: number | null;
  track_total: number | null;
  comment: string;
  copyright: string;
  url: string;
  artist_url: string;
  explicit: boolean;
  lyrics: string;
  encoder: string;
}

/** Fields to write. Anything blank or missing is not written. */
export interface TagFields {
  title?: string | null;
  version?: string | null;
  artist?: string | null;
  album_artist?: string | null;
  album?: string | null;
  remixer?: string | null;
  original_artist?: string | null;
  genre?: string | null;
  bpm?: number | string | null;
  key?: string | null;
  isrc?: string | null;
  writers?: string | null;
  producers?: string | null;
  publisher?: string | null;
  /** YYYY-MM-DD writes TYER and TDAT; otherwise `year` is written. */
  date?: string | null;
  year?: string | null;
  track_number?: number | null;
  track_total?: number | null;
  /** ID3 TPOS; "1/1" when left out. */
  disc?: string | null;
  comment?: string | null;
  copyright?: string | null;
  url?: string | null;
  artist_url?: string | null;
  explicit?: boolean | null;
  length_ms?: number | string | null;
  /** RIFF ISFT and the Vorbis ENCODER. */
  software?: string | null;
}

export type TagFormat = "wav" | "aiff" | "aifc" | "flac" | "mp3" | "mp4" | "ogg" | "ogg-vorbis" | "opus";

export interface ReadTagsResult {
  format: TagFormat;
  /** The tag containers found, in file order: `id3v2.3`, `id3v1.1`, `riff-info`, `bext`, `acid`, `aiff-text`, `vorbis-comment`, `ilst`, `apev2`. */
  containers: string[];
  entries: TagEntry[];
  fields: ReadFields;
  picture: TagPicture | null;
}
