// @btkulka/reccobeats-client: ReccoBeats' audio features and track data by Spotify track ID, and
// key names and the Camelot wheel. Built on @btkulka/http-kit. Browser-safe: no node:* imports, no Buffer.

export {
  createReccoBeatsClient,
  RECCOBEATS_API_URL,
  RECCOBEATS_MAX_IDS,
  ReccoBeatsError,
  spotifyIdFromHref,
  type LookupOptions,
  type ReccoBeatsAudioFeatures,
  type ReccoBeatsClient,
  type ReccoBeatsClientOptions,
  type ReccoBeatsTrack,
} from "./client.js";
export {
  CAMELOT_CODES,
  camelot,
  camelotNeighbors,
  keyName,
  keyShortName,
  MAJOR_NAMES,
  MINOR_NAMES,
  normalizeCamelot,
  parseCamelot,
  type KeyMode,
  type MusicalKey,
} from "./keys.js";
