// What GitHub sends back, as much of it as an app reads. Field names stay as GitHub writes them (snake_case),
// so its REST reference reads straight across; anything left out here is still in the object.

/** A user as GitHub sends it inside other things (an issue's author, an assignee). */
export interface GitHubUserRef {
  login: string;
  id: number;
  avatar_url: string;
  html_url: string;
  type?: "User" | "Bot" | "Organization" | (string & {});
}

/** `GET /user`: who the token signs in as. */
export interface GitHubUser extends GitHubUserRef {
  name: string | null;
  email?: string | null;
  company?: string | null;
}

export interface GitHubLabel {
  id: number;
  name: string;
  color: string;
  description?: string | null;
}

/** An issue or a pull request, as search sends it (a pull request has `pull_request`). */
export interface GitHubIssue {
  id: number;
  node_id: string;
  number: number;
  title: string;
  state: "open" | "closed" | (string & {});
  state_reason?: string | null;
  /** The page on github.com. */
  html_url: string;
  /** The API address of the issue. */
  url: string;
  /** The API address of its repository (`https://api.github.com/repos/<owner>/<repo>`). */
  repository_url: string;
  user: GitHubUserRef | null;
  assignees?: GitHubUserRef[] | null;
  labels: GitHubLabel[];
  comments: number;
  draft?: boolean;
  /** There only for a pull request. */
  pull_request?: { url: string; html_url: string; merged_at?: string | null };
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  body?: string | null;
  author_association?: string;
}

/** `GET /search/issues`. */
export interface GitHubSearchResult<T = GitHubIssue> {
  /** Every match, though only the first 1 000 can be paged to. */
  total_count: number;
  /** True when GitHub's search timed out and the count may be short. */
  incomplete_results: boolean;
  items: T[];
  /**
   * Orgs (their ids) whose matches GitHub left out because the token isn't authorized for their SAML SSO
   * (`X-GitHub-SSO: partial-results`). Not GitHub's field: this package adds it when the header is there.
   */
  ssoOrganizations?: number[];
}

/** Why a notification came: `review_requested`, `mention`, `assign`, `author`, `comment`, `subscribed`… */
export type GitHubNotificationReason =
  | "approval_requested"
  | "assign"
  | "author"
  | "ci_activity"
  | "comment"
  | "invitation"
  | "manual"
  | "member_feature_requested"
  | "mention"
  | "review_requested"
  | "security_alert"
  | "security_advisory_credit"
  | "state_change"
  | "subscribed"
  | "team_mention"
  | (string & {});

/** One thread of `GET /notifications`. */
export interface GitHubNotification {
  id: string;
  unread: boolean;
  reason: GitHubNotificationReason;
  updated_at: string;
  last_read_at: string | null;
  subject: {
    title: string;
    /** The API address of the issue, pull request, release…; null for some kinds. */
    url: string | null;
    latest_comment_url: string | null;
    type: "Issue" | "PullRequest" | "Release" | "Commit" | "Discussion" | "CheckSuite" | (string & {});
  };
  repository: {
    id: number;
    name: string;
    full_name: string;
    html_url: string;
    private: boolean;
    owner: GitHubUserRef;
  };
  url: string;
  subscription_url: string;
}
