// DX's Web API as Ben's apps call it: a personal access token in, and the methods a dashboard reads. The API
// is RPC style, `https://api.getdx.com/<family>.<method>`, a GET with a query string or a POST with JSON, and
// every answer carries `ok`: DX can say no with a 200, so `ok: false` is a failure whatever the status.
// Built on @btkulka/http-kit: a per-attempt timeout, the caller's AbortSignal, a 429 that waits out
// Retry-After (1 000 requests a minute), a 5xx or a dropped connection that backs off, an abort or another
// refusal never retried. Browser-safe: no node:*.

import { defaultFetch, request, withQuery, type FetchLike, type FormFields } from "@btkulka/http-kit";
import { DxAuthError, dxError, invalid, wrap } from "./errors.js";
import type { DxDxiScores, DxSnapshot, DxTeam, DxTeamSummary, DxWhoami } from "./types.js";

export const DX_API_URL = "https://api.getdx.com";
/** DX's web app. */
export const DX_APP_URL = "https://app.getdx.com";

export interface DxClientOptions {
  /** A personal access token (DX › Settings › Personal access tokens). Empty: every call throws DxAuthError without a request. */
  token: string | null | undefined;
  /** Defaults to the global fetch. `(url, init) => Promise<{ ok, status, headers?, text() }>` is enough. */
  fetch?: FetchLike;
  /** Default https://api.getdx.com */
  baseUrl?: string;
  /** Per attempt. Default 15 000. */
  timeoutMs?: number;
  /** Attempts in all for a 429, a 5xx, a timeout or a dropped connection. Default 3. */
  attempts?: number;
  /** The first backoff wait, doubled each retry; a 429's Retry-After replaces it. Default 1 000. */
  baseDelayMs?: number;
}

export interface CallOptions {
  signal?: AbortSignal;
}

export interface MethodCallOptions extends CallOptions {
  /** POST the params as JSON instead of a GET with a query string. */
  post?: boolean;
}

export interface TeamQuery {
  /** DX's id for the team. */
  teamId?: string;
  /** The team's id in the organization's own records. */
  referenceId?: string;
}

export interface DxiScoresQuery {
  /** A completed snapshot (`snapshots.latest()`'s `id`). */
  snapshotId: string;
  /** Only these teams, each with the teams under it. Default the whole organization. */
  teamIds?: string[];
  /** Only these snapshot teams (a team as it was when the snapshot ran), each with the ones under it. */
  snapshotTeamIds?: string[];
  /** Only these user groups. */
  groupIds?: string[];
  /** Only these branches; the selection has to include the main one. */
  branchIds?: string[];
  /** Only people with these attribute values. */
  attributeIds?: string[];
}

export interface TeamsApi {
  /** `teams.list`: every team in the account. Scope snapshots:read. */
  list(options?: CallOptions): Promise<DxTeamSummary[]>;
  /** `teams.info`: one team, by DX's id or the organization's reference id. Scope snapshots:read. */
  info(query: TeamQuery, options?: CallOptions): Promise<DxTeam>;
  /** `teams.findByMembers`: the team these people (and, optionally, their manager) make. Scope snapshots:read. */
  findByMembers(emails: string[], options?: CallOptions): Promise<DxTeam>;
}

export interface SnapshotsApi {
  /** `snapshots.list`: every snapshot, in the order DX gives (it promises none). Scope snapshots:read. */
  list(options?: CallOptions): Promise<DxSnapshot[]>;
  /** The newest completed snapshot that wasn't deleted (by `scheduled_for`, then `completed_at`), or undefined. */
  latest(options?: CallOptions): Promise<DxSnapshot | undefined>;
  /** `snapshots.dxiScores`: a completed snapshot's DXI score and its drivers. The score is `results[0].score`. Scope snapshots:read. */
  dxiScores(query: DxiScoresQuery, options?: CallOptions): Promise<DxDxiScores>;
}

export interface DxClient {
  /** `auth.whoami` (no scope): the token's account, and for a personal token its user and their team. */
  whoami(options?: CallOptions): Promise<DxWhoami>;
  teams: TeamsApi;
  snapshots: SnapshotsApi;
  /**
   * Any method: `call("snapshots.driverScores", { snapshot_id, team_ids: ["a", "b"] })`. A GET with a query
   * string by default (a list becomes comma-separated, as DX takes it); `post: true` sends the params as JSON.
   * Resolves with DX's whole answer, `ok` included.
   */
  call<T = unknown>(method: string, params?: Record<string, unknown>, options?: MethodCallOptions): Promise<T>;
}

/** A query string value: a list comma-separated, a Date as ISO 8601, nothing for null or undefined. */
function queryOf(params: Record<string, unknown>): FormFields {
  const out: FormFields = {};
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) {
      const list = v.filter((x) => x !== undefined && x !== null && String(x) !== "").map(String);
      if (list.length) out[k] = list.join(",");
    } else if (v instanceof Date) out[k] = v.toISOString();
    else if (typeof v === "object") out[k] = JSON.stringify(v);
    else out[k] = v as string | number | boolean;
  }
  return out;
}

const ids = (list: string[] | undefined) => {
  const out = (list ?? []).map((s) => s.trim()).filter(Boolean);
  return out.length ? out : undefined;
};

/** Newest first by the day it was scheduled for, then by when it closed. */
const newestFirst = (a: DxSnapshot, b: DxSnapshot) =>
  (b.scheduled_for ?? "").localeCompare(a.scheduled_for ?? "") || (b.completed_at ?? "").localeCompare(a.completed_at ?? "");

export function createDxClient(options: DxClientOptions): DxClient {
  const token = (options.token ?? "").trim();
  const fetchImpl = options.fetch ?? defaultFetch();
  const baseUrl = (options.baseUrl ?? DX_API_URL).replace(/\/+$/, "");
  const timeoutMs = options.timeoutMs ?? 15_000;
  const attempts = Math.max(1, Math.floor(options.attempts ?? 3));
  const baseDelayMs = options.baseDelayMs ?? 1_000;

  async function call<T>(method: string, params: Record<string, unknown> = {}, o: MethodCallOptions = {}): Promise<T> {
    if (!token) throw new DxAuthError("No DX token: pass a personal access token as `token`.", { code: "missing_token" });
    const name = method.trim().replace(/^\/+/, "");
    if (!/^[A-Za-z][\w.]*$/.test(name)) throw invalid(`Not a DX method: "${method}" (they look like teams.list).`);
    const base = `${baseUrl}/${name}`;
    const url = o.post ? base : withQuery(base, queryOf(params));
    const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: "application/json" };
    if (o.post) headers["Content-Type"] = "application/json";
    try {
      const r = await request(
        fetchImpl,
        url,
        { method: o.post ? "POST" : "GET", headers, body: o.post ? JSON.stringify(params) : undefined },
        { timeoutMs, attempts, baseDelayMs, signal: o.signal, label: `DX ${name}`, error: (res, u) => dxError(res, u, name) },
      );
      const body = r.json as { ok?: unknown } | undefined;
      // A 200 that says ok: false is a refusal; never retried, since it was an answer.
      if (body && typeof body === "object" && body.ok === false) throw dxError(r, url, name);
      return r.json as T;
    } catch (err) {
      throw wrap(err);
    }
  }

  const listSnapshots = async (o: CallOptions = {}) => {
    const r = await call<{ snapshots?: DxSnapshot[] }>("snapshots.list", {}, o);
    return Array.isArray(r?.snapshots) ? r.snapshots : [];
  };

  return {
    whoami: (o) => call<DxWhoami>("auth.whoami", {}, o),
    teams: {
      list: async (o) => {
        const r = await call<{ teams?: DxTeamSummary[] }>("teams.list", {}, o);
        return Array.isArray(r?.teams) ? r.teams : [];
      },
      info: async (q, o) => {
        const team_id = q.teamId?.trim() || undefined;
        const reference_id = q.referenceId?.trim() || undefined;
        if (!team_id && !reference_id) throw invalid("teams.info needs a teamId or a referenceId.");
        const r = await call<{ team?: DxTeam }>("teams.info", { team_id, reference_id }, o);
        return r?.team ?? {};
      },
      findByMembers: async (emails, o) => {
        const list = ids(emails);
        if (!list) throw invalid("teams.findByMembers needs at least one email.");
        const r = await call<{ team?: DxTeam }>("teams.findByMembers", { team_emails: list }, o);
        return r?.team ?? {};
      },
    },
    snapshots: {
      list: listSnapshots,
      latest: async (o) => (await listSnapshots(o)).filter((s) => !s.deleted_at && s.completed_at).sort(newestFirst)[0],
      dxiScores: async (q, o) => {
        const snapshot_id = q.snapshotId?.trim();
        if (!snapshot_id) throw invalid("snapshots.dxiScores needs a snapshotId (a completed snapshot: snapshots.latest()).");
        return call<DxDxiScores>(
          "snapshots.dxiScores",
          {
            snapshot_id,
            team_ids: ids(q.teamIds),
            snapshot_team_ids: ids(q.snapshotTeamIds),
            group_ids: ids(q.groupIds),
            branch_ids: ids(q.branchIds),
            attribute_ids: ids(q.attributeIds),
          },
          o,
        );
      },
    },
    call,
  };
}

/** A page of DX's web app: `dxAppUrl()` is https://app.getdx.com, `dxAppUrl("/teams")` its teams. */
export function dxAppUrl(path = ""): string {
  const p = path.trim();
  return p ? `${DX_APP_URL}${p.startsWith("/") ? p : `/${p}`}` : DX_APP_URL;
}
