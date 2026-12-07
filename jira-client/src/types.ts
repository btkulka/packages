// What Jira sends back, as much of it as an app reads. Jira's own field names, so its API reference
// reads straight across.

/** `GET /rest/api/3/myself`. */
export interface JiraUser {
  accountId: string;
  /** "atlassian" for a person, "app" for a bot, "customer" for a service desk customer. */
  accountType?: "atlassian" | "app" | "customer" | (string & {});
  active?: boolean;
  displayName: string;
  /** null when the person's privacy settings hide it. */
  emailAddress?: string | null;
  avatarUrls?: { "16x16"?: string; "24x24"?: string; "32x32"?: string; "48x48"?: string };
  timeZone?: string;
  locale?: string;
  self?: string;
}

/** A person as an issue field holds one (assignee, reporter). */
export interface JiraUserRef {
  accountId: string;
  displayName?: string;
  emailAddress?: string | null;
  avatarUrls?: JiraUser["avatarUrls"];
  active?: boolean;
  self?: string;
}

/** The fields Jira sends for the names asked for in `fields` (summary, status…); any other field by its id. */
export interface JiraIssueFields {
  summary?: string;
  status?: { name: string; id?: string; statusCategory?: { key: "new" | "indeterminate" | "done" | (string & {}); name?: string; colorName?: string } };
  assignee?: JiraUserRef | null;
  reporter?: JiraUserRef | null;
  priority?: { name: string; id?: string; iconUrl?: string } | null;
  issuetype?: { name: string; id?: string; iconUrl?: string; subtask?: boolean };
  project?: { key: string; name?: string; id?: string };
  created?: string;
  updated?: string;
  duedate?: string | null;
  labels?: string[];
  [field: string]: unknown;
}

/** One issue from `search/jql`: only `id` unless `fields` named some. */
export interface JiraIssue {
  id: string;
  key?: string;
  self?: string;
  fields?: JiraIssueFields;
}

/** A page of `search/jql`. There's no total: `count` is the way to a number. */
export interface JiraSearchPage {
  issues: JiraIssue[];
  /** Pass it back as `nextPageToken` for the next page; absent on the last. */
  nextPageToken?: string;
  isLast: boolean;
}
