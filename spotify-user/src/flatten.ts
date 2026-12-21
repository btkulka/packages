// Raw Web API objects into the flattened shapes. Pure functions, tested on their own.

import { parseSpotifyId, type SpotifyIdKind } from "@btkulka/spotify-client";

import type {
  PlaylistEntry,
  RawArtist,
  RawImage,
  RawPlaylist,
  RawPlaylistItem,
  RawTrack,
  RawUser,
  UserArtist,
  UserPlaylist,
  UserProfile,
  UserTrack,
} from "./types.js";

const OPEN = "https://open.spotify.com";

/** The largest image's URL (Spotify lists them largest first, but not always). */
export function imageUrl(images: RawImage[] | null | undefined): string | null {
  if (!images?.length) return null;
  const sorted = [...images].sort((a, b) => (b.width ?? 0) - (a.width ?? 0));
  return sorted[0]?.url ?? null;
}

export function toUserTrack(t: RawTrack): UserTrack {
  const type = t.type === "episode" ? "episode" : "track";
  const id = t.id ?? "";
  const albumLike = type === "episode" ? t.show : t.album;
  return {
    id,
    uri: t.uri ?? (id ? `spotify:${type}:${id}` : ""),
    type,
    name: t.name ?? "",
    artists: (t.artists ?? []).map((a) => ({ id: a.id ?? "", name: a.name ?? "" })),
    album: {
      id: albumLike?.id ?? "",
      name: albumLike?.name ?? "",
      releaseDate: (type === "episode" ? t.release_date : t.album?.release_date) ?? null,
      imageUrl: imageUrl(albumLike?.images ?? t.images),
    },
    durationMs: t.duration_ms ?? 0,
    explicit: t.explicit ?? false,
    isLocal: t.is_local ?? (t.uri?.startsWith("spotify:local:") ?? false),
    isPlayable: typeof t.is_playable === "boolean" ? t.is_playable : null,
    isrc: typeof t.external_ids?.isrc === "string" ? t.external_ids.isrc : null,
    url: t.external_urls?.spotify ?? (id ? `${OPEN}/${type}/${id}` : ""),
  };
}

export function toUserArtist(a: RawArtist): UserArtist {
  return {
    id: a.id,
    uri: a.uri ?? `spotify:artist:${a.id}`,
    name: a.name ?? "",
    genres: Array.isArray(a.genres) ? a.genres.filter((g): g is string => typeof g === "string") : [],
    imageUrl: imageUrl(a.images),
    url: a.external_urls?.spotify ?? `${OPEN}/artist/${a.id}`,
  };
}

export function toUserPlaylist(p: RawPlaylist): UserPlaylist {
  return {
    id: p.id,
    uri: p.uri ?? `spotify:playlist:${p.id}`,
    name: p.name ?? "",
    description: p.description ?? "",
    public: typeof p.public === "boolean" ? p.public : null,
    collaborative: p.collaborative ?? false,
    ownerId: p.owner?.id ?? "",
    ownerName: p.owner?.display_name ?? p.owner?.id ?? "",
    snapshotId: p.snapshot_id ?? "",
    total: p.items?.total ?? p.tracks?.total ?? 0,
    imageUrl: imageUrl(p.images),
    url: p.external_urls?.spotify ?? `${OPEN}/playlist/${p.id}`,
  };
}

/** A playlist row; `item` is today's key, `track` the old one. */
export function toPlaylistEntry(raw: RawPlaylistItem, position: number): PlaylistEntry {
  const t = raw.item ?? raw.track ?? null;
  return {
    position,
    addedAt: raw.added_at ?? null,
    addedBy: raw.added_by?.id ?? null,
    isLocal: raw.is_local ?? t?.is_local ?? false,
    track: t && (t.uri || t.id) ? toUserTrack(t) : null,
  };
}

export function toUserProfile(u: RawUser): UserProfile {
  return {
    id: u.id,
    uri: u.uri ?? `spotify:user:${u.id}`,
    displayName: u.display_name ?? u.id,
    imageUrl: imageUrl(u.images),
    url: u.external_urls?.spotify ?? `${OPEN}/user/${u.id}`,
  };
}

/** `spotify:track:<id>` from an ID, URI or open.spotify.com link of that kind (spotify-client's parsing); null for anything else. */
export function toUri(kind: SpotifyIdKind, input: string): string | null {
  const id = parseSpotifyId(input, kind);
  return id ? `spotify:${kind}:${id}` : null;
}
