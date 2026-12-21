// What the client hands back: flattened shapes an app can store and show, and the raw Web API objects
// they come from (the fields read; Spotify sends more). Shapes follow the Personal tier as of December 2026:
// a playlist's count is `items.total` (`tracks` is deprecated), a playlist entry's track is `item` (`track` is
// the old name, still read), and track and artist popularity, artist followers and the user's email,
// country and product are gone. An artist's genres are read when Spotify sends them.

export type TimeRange = "short_term" | "medium_term" | "long_term";

// ---- flattened ----

export interface UserArtistRef {
  id: string;
  name: string;
}

/** A track (or episode) as the client hands it back. */
export interface UserTrack {
  /** Empty for a local file. */
  id: string;
  /** `spotify:track:…`, `spotify:episode:…` or `spotify:local:…`. What playlist writes take. */
  uri: string;
  type: "track" | "episode";
  name: string;
  artists: UserArtistRef[];
  album: { id: string; name: string; releaseDate: string | null; imageUrl: string | null };
  durationMs: number;
  explicit: boolean;
  /** A local file: in the playlist, but the Web API can't add one anywhere. */
  isLocal: boolean;
  /** False when Spotify says it can't play in the market asked for; null when it didn't say. */
  isPlayable: boolean | null;
  /** The International Standard Recording Code, when Spotify sends it: the same recording across releases. */
  isrc: string | null;
  url: string;
}

export interface UserArtist {
  id: string;
  uri: string;
  name: string;
  /** Spotify's genres for the artist; empty when it no longer sends them. */
  genres: string[];
  imageUrl: string | null;
  url: string;
}

export interface UserPlaylist {
  id: string;
  uri: string;
  name: string;
  description: string;
  public: boolean | null;
  collaborative: boolean;
  ownerId: string;
  ownerName: string;
  /** Changes with every edit: what a write passes back to say which version it meant. */
  snapshotId: string;
  /** Items in it (local files and unavailable ones included). */
  total: number;
  imageUrl: string | null;
  url: string;
}

/** One row of a playlist, at its position. `track` is null when Spotify no longer has it. */
export interface PlaylistEntry {
  position: number;
  addedAt: string | null;
  addedBy: string | null;
  isLocal: boolean;
  track: UserTrack | null;
}

export interface SavedTrack {
  addedAt: string;
  track: UserTrack;
}

export interface PlayedTrack {
  playedAt: string;
  track: UserTrack;
  /** What it was played from: `spotify:playlist:…`, an album, an artist. */
  contextUri: string | null;
}

export interface UserProfile {
  id: string;
  uri: string;
  displayName: string;
  imageUrl: string | null;
  url: string;
}

// ---- raw ----

export interface RawImage {
  url: string;
  height?: number | null;
  width?: number | null;
}

export interface RawArtist {
  id: string;
  uri?: string;
  name: string;
  genres?: string[];
  images?: RawImage[];
  external_urls?: { spotify?: string };
  [key: string]: unknown;
}

export interface RawTrack {
  id: string | null;
  uri: string;
  type?: string;
  name: string;
  artists?: { id?: string | null; name: string; [key: string]: unknown }[];
  album?: { id?: string | null; name?: string; images?: RawImage[]; release_date?: string; [key: string]: unknown };
  /** An episode's show stands where a track's album does. */
  show?: { id?: string; name?: string; images?: RawImage[]; [key: string]: unknown };
  images?: RawImage[];
  release_date?: string;
  duration_ms?: number;
  explicit?: boolean;
  is_local?: boolean;
  is_playable?: boolean;
  external_ids?: { isrc?: string; [key: string]: unknown };
  external_urls?: { spotify?: string };
  [key: string]: unknown;
}

export interface RawPlaylist {
  id: string;
  uri?: string;
  name: string;
  description?: string | null;
  public?: boolean | null;
  collaborative?: boolean;
  owner?: { id?: string; display_name?: string | null };
  snapshot_id?: string;
  images?: RawImage[] | null;
  items?: { total?: number; [key: string]: unknown } | null;
  /** Deprecated for `items`; still read when it's the one sent. */
  tracks?: { total?: number; [key: string]: unknown } | null;
  external_urls?: { spotify?: string };
  [key: string]: unknown;
}

export interface RawPlaylistItem {
  added_at?: string | null;
  added_by?: { id?: string } | null;
  is_local?: boolean;
  item?: RawTrack | null;
  /** The old name for `item`. */
  track?: RawTrack | null;
}

export interface RawPage<T> {
  items?: (T | null)[];
  total?: number;
  limit?: number;
  offset?: number;
  next?: string | null;
}

export interface RawUser {
  id: string;
  uri?: string;
  display_name?: string | null;
  images?: RawImage[];
  external_urls?: { spotify?: string };
  [key: string]: unknown;
}
