// @btkulka/spotify-user: Spotify as a signed-in person. PKCE sign-in and refresh (a token store the app hands
// in), and the user calls on the Personal tier's paths. Built on @btkulka/http-kit; ID parsing is
// @btkulka/spotify-client's. Browser-safe: no node:* imports, no Buffer. The loopback sign-in, which needs
// node:http, is "@btkulka/spotify-user/loopback".
// Source imports use .js extensions; no import.meta or top-level await (the CommonJS build needs neither).

export {
  createSpotifyUserClient,
  memoryTokenStore,
  ARTISTS_BATCH,
  LIBRARY_BATCH,
  PLAYLIST_BATCH,
  SEARCH_MAX_OFFSET,
  SEARCH_PAGE,
  SPOTIFY_API_URL,
  type CallOptions,
  type ListOptions,
  type PlaylistDetails,
  type SpotifyRequest,
  type SpotifyUserClient,
  type SpotifyUserClientOptions,
  type SpotifyUserTokenStore,
} from "./client.js";
export {
  authorize,
  authorizeUrl,
  base64Url,
  challengeFor,
  exchangeCode,
  randomVerifier,
  readCallback,
  refreshToken,
  SPOTIFY_AUTHORIZE_URL,
  SPOTIFY_TOKEN_URL,
  SPOTIFY_USER_SCOPES,
  type Authorization,
  type AuthorizeOptions,
  type SpotifyUserToken,
  type TokenRequestOptions,
} from "./pkce.js";
export { SpotifyAuthError, SpotifyUserError, isSpotifyUserError, needsSignIn, type SpotifyUserErrorInit } from "./errors.js";
export { imageUrl, toPlaylistEntry, toUri, toUserArtist, toUserPlaylist, toUserProfile, toUserTrack } from "./flatten.js";
export { isSpotifyClientId, spotifyUserFromEnv, SPOTIFY_USER_ENV, type SpotifyUserCredential, type SpotifyUserField } from "./credential.js";
export type {
  PlayedTrack,
  PlaylistEntry,
  RawArtist,
  RawImage,
  RawPage,
  RawPlaylist,
  RawPlaylistItem,
  RawTrack,
  RawUser,
  SavedTrack,
  TimeRange,
  UserArtist,
  UserArtistRef,
  UserPlaylist,
  UserProfile,
  UserTrack,
} from "./types.js";
export type { FetchLike, FetchLikeInit, FetchLikeResponse } from "@btkulka/http-kit";
