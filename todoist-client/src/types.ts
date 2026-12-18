// Todoist API v1 shapes, as the Sync endpoint and the REST-style endpoints send them. Only what Ben's apps read is
// typed; everything else Todoist sends is still there on the objects.

/** A due date. `date` is a day (2026-12-17) or a wall-clock time (2026-12-17T15:00:00); `datetime` is set when it has a time, with a Z when it's a fixed instant. */
export interface TodoistDue {
  date: string;
  datetime?: string | null;
  timezone?: string | null;
  /** Todoist's words for it: "every fri", "Dec 24 3pm". */
  string?: string;
  is_recurring?: boolean;
  lang?: string;
}

/** A task ("item" to the Sync API). */
export interface TodoistTask {
  id: string;
  content: string;
  description?: string;
  project_id: string;
  section_id?: string | null;
  parent_id?: string | null;
  /** Its place among the tasks beside it. */
  child_order?: number;
  labels?: string[];
  /** The API's priority: 4 is the most urgent (P1 in the apps), 1 is none (P4). */
  priority: number;
  due?: TodoistDue | null;
  deadline?: { date: string; lang?: string } | null;
  duration?: { amount: number; unit: string } | null;
  added_at?: string | null;
  completed_at?: string | null;
  responsible_uid?: string | null;
  /** In a sync's delta: done, or deleted, so it leaves a copy. */
  checked?: boolean;
  is_deleted?: boolean;
  [key: string]: unknown;
}

export interface TodoistProject {
  id: string;
  name: string;
  color?: string;
  parent_id?: string | null;
  child_order?: number;
  order_key?: string | null;
  inbox_project?: boolean;
  is_favorite?: boolean;
  is_archived?: boolean;
  is_deleted?: boolean;
  [key: string]: unknown;
}

export interface TodoistSection {
  id: string;
  name: string;
  project_id: string;
  section_order?: number;
  order_key?: string | null;
  is_archived?: boolean;
  is_deleted?: boolean;
  [key: string]: unknown;
}

export interface TodoistLabel {
  id: string;
  name: string;
  color?: string;
  item_order?: number;
  is_favorite?: boolean;
  is_deleted?: boolean;
  [key: string]: unknown;
}

/** A comment (a "note" to the Sync API) as GET /comments sends it. */
export interface TodoistComment {
  id: string;
  item_id?: string;
  content?: string;
  posted_at?: string | null;
  file_attachment?: Record<string, unknown> | null;
  is_deleted?: boolean;
  [key: string]: unknown;
}

export interface TodoistUser {
  id: string;
  email?: string;
  full_name?: string;
  tz_info?: { timezone?: string; gmt_string?: string };
  inbox_project_id?: string;
  [key: string]: unknown;
}

/** GET /tasks/completed/stats: the productivity stats behind the apps' charts. */
export interface TodoistStatsReply {
  completed_count: number;
  days_items: { date: string; total_completed: number; items?: unknown[] }[];
  week_items: { from: string; to: string; total_completed: number; items?: unknown[] }[];
  goals: {
    daily_goal: number;
    weekly_goal: number;
    current_daily_streak?: { count: number; start?: string; end?: string };
    max_daily_streak?: { count: number; start?: string; end?: string };
    [key: string]: unknown;
  };
  karma: number;
  karma_trend: string;
  [key: string]: unknown;
}

/** A Sync API command. `temp_id` names what it adds, for later commands in the same request and for `temp_id_mapping`. `uuid` is made when left out. */
export interface TodoistCommand {
  type: string;
  args: Record<string, unknown>;
  temp_id?: string;
  uuid?: string;
}

/** A command Todoist turned down, as sync_status gives it. */
export interface TodoistCommandFailure {
  error?: string;
  error_code?: number;
  error_tag?: string;
  http_code?: number;
  error_extra?: { explanation?: string; [key: string]: unknown };
}

/** The resource types a sync can ask for. */
export type TodoistResource =
  | "items"
  | "projects"
  | "sections"
  | "labels"
  | "notes"
  | "project_notes"
  | "filters"
  | "reminders"
  | "user"
  | "collaborators"
  | "stats"
  | "all"
  | (string & {});

/** POST /sync's answer: what changed (everything, on a full sync), the next token, and how each command went. */
export interface TodoistSyncReply {
  sync_token?: string;
  full_sync?: boolean;
  items?: TodoistTask[];
  projects?: TodoistProject[];
  sections?: TodoistSection[];
  labels?: TodoistLabel[];
  notes?: TodoistComment[];
  sync_status?: Record<string, "ok" | TodoistCommandFailure>;
  temp_id_mapping?: Record<string, string>;
  [key: string]: unknown;
}
