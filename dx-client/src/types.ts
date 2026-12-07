// What DX sends back, typed from its Web API reference (docs.getdx.com/webapi, read 2026-11-25). Field names
// stay as DX writes them (snake_case), so the reference reads straight across. Every answer also has `ok`.

/** A person as DX sends them inside other things. */
export interface DxPerson {
  id: string;
  name: string;
  email: string;
}

/** `auth.whoami`: who the token belongs to. */
export interface DxWhoami {
  ok: true;
  /** A personal access token, or an organization's Web API token (no user or team then). */
  auth_token_type: "personal_access_token" | "account_web_api_token" | (string & {});
  account: { name: string };
  /** Null for an organization token. */
  user: DxPerson | null;
  /** The user's team; null for an organization token, or a user on no team. */
  team: {
    id: string;
    name: string;
    lead?: DxPerson | null;
    contributors?: DxPerson[];
  } | null;
}

/** One team of `teams.list`. */
export interface DxTeamSummary {
  id: string;
  name: string;
  parent_id: string | null;
  manager_id: string | null;
  /** The ids above it, from the top. */
  ancestors: string[];
  /** True when other teams sit under it (not the parent itself). */
  parent: boolean;
  last_changed_at: string;
  /** How many people are on it. */
  contributors: number;
  /** The team's id in the organization's own records (an HRIS id), when it has one. */
  reference_id: string | null;
}

/** A team lead as `teams.info` sends them. */
export interface DxTeamLead extends DxPerson {
  avatar?: string;
  github_username?: string;
  developer?: boolean;
  tz?: string;
}

/**
 * One team. `teams.info` sends `lead` and `contributors`; `teams.findByMembers` sends `id`, `name`, `members`
 * and `manager`. Whatever else DX adds is there too.
 */
export interface DxTeam {
  id?: string;
  name?: string;
  lead?: DxTeamLead | null;
  contributors?: DxPerson[];
  members?: DxPerson[];
  manager?: DxPerson | null;
  [field: string]: unknown;
}

/** One snapshot (a DX survey run) of `snapshots.list`. */
export interface DxSnapshot {
  id: string;
  account_id: string;
  /** The day it was scheduled for, `YYYY-MM-DD`. */
  scheduled_for: string;
  /** When it closed; null while it's still running. */
  completed_at: string | null;
  /** How many people answered. */
  completed_count: number;
  /** How many were asked. */
  total_count: number;
  last_result_change_at: string | null;
  /** Set when it was deleted. */
  deleted_at: string | null;
}

/** An id and a name, as the score filters echo them back. */
export interface DxNamed {
  id: string;
  name: string;
}

/** What a scores call was filtered by, echoed back. */
export interface DxScoreFilters {
  snapshot: {
    id: string;
    scheduled_for: string;
    completed_at: string | null;
    completed_count: number;
    total_count: number;
  };
  teams: DxNamed[];
  snapshot_teams: DxNamed[];
  groups: DxNamed[];
  branches: DxNamed[];
  attribute_groups: Array<DxNamed & { [field: string]: unknown }>;
}

/** Industry percentiles for a driver. */
export interface DxBenchmark {
  /** "All companies", say. */
  name: string;
  p_50: number;
  p_75: number;
  p_90: number;
  year: number;
}

/** One driver behind the DXI score ("Ease of release"). */
export interface DxDriverScore {
  id: string;
  name: string;
  /** The survey question. */
  prompt: string;
  target_role: "dev" | "nondev" | "all" | (string & {});
  benchmark: DxBenchmark | null;
  /** Null when hidden (too few answers). */
  score: number | null;
}

/** The DXI score for the selection. */
export interface DxDxiResult {
  /** True when the survey used a five-point scale. */
  is_five_point_scale: boolean;
  /** The DXI score; null when `hidden`. */
  score: number | null;
  /** Too few answers for the account's minimum: every score here is null. */
  hidden: boolean;
  drivers: DxDriverScore[];
}

/** `snapshots.dxiScores`: the DXI score is `results[0].score` (null when `results[0].hidden`). */
export interface DxDxiScores {
  ok: true;
  filters: DxScoreFilters;
  results: DxDxiResult[];
}
