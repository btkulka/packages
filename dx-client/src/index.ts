// @btkulka/dx-client: DX's Web API (getdx.com) for Ben's apps. A personal access token in; who it signs in as,
// teams, snapshots and a snapshot's DXI scores, and any other method by name. Every answer's `ok` is checked.
// Built on @btkulka/http-kit. Browser-safe: no node:* imports, no Buffer.
// Source imports use .js extensions; no import.meta or top-level await (the CommonJS build needs neither).

export {
  createDxClient,
  DX_API_URL,
  DX_APP_URL,
  dxAppUrl,
  type CallOptions,
  type DxClient,
  type DxClientOptions,
  type DxiScoresQuery,
  type MethodCallOptions,
  type SnapshotsApi,
  type TeamQuery,
  type TeamsApi,
} from "./client.js";
export { DxAuthError, DxError, isDxError, type DxErrorCode, type DxErrorInit } from "./errors.js";
export type {
  DxBenchmark,
  DxDriverScore,
  DxDxiResult,
  DxDxiScores,
  DxNamed,
  DxPerson,
  DxScoreFilters,
  DxSnapshot,
  DxTeam,
  DxTeamLead,
  DxTeamSummary,
  DxWhoami,
} from "./types.js";
export { DX_ENV, dxFromEnv, hasDxAuth, type DxCredential, type DxField } from "./credential.js";
export type { FetchLike, FetchLikeInit, FetchLikeResponse } from "@btkulka/http-kit";
