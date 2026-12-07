// What Bitbucket sends back, as much of it as an app reads. Bitbucket's own field names
// (snake_case), so its API reference reads straight across.

export interface BitbucketLink {
  href: string;
  name?: string;
}

/** `GET /user`. */
export interface BitbucketUser {
  /** With braces: `{a1b2c3…}`. */
  uuid: string;
  /** The Atlassian account id, the same one Jira knows. */
  account_id?: string;
  display_name: string;
  nickname?: string;
  type?: "user" | (string & {});
  created_on?: string;
  links?: { avatar?: BitbucketLink; html?: BitbucketLink; self?: BitbucketLink };
}

/** A person as a pull request names one (author, reviewers, participants). */
export interface BitbucketUserRef {
  uuid?: string;
  account_id?: string;
  display_name?: string;
  nickname?: string;
  type?: string;
  links?: { avatar?: BitbucketLink; html?: BitbucketLink };
}

export interface BitbucketRepository {
  uuid?: string;
  /** `workspace/repo-slug`: what `pullRequests` takes. */
  full_name: string;
  name: string;
  slug?: string;
  is_private?: boolean;
  description?: string;
  updated_on?: string;
  created_on?: string;
  mainbranch?: { name: string } | null;
  workspace?: { slug: string; name?: string; uuid?: string };
  project?: { key: string; name?: string };
  links?: { html?: BitbucketLink; avatar?: BitbucketLink };
}

/** Someone on a pull request: a reviewer, or anyone who commented or approved. */
export interface BitbucketParticipant {
  user?: BitbucketUserRef;
  role: "REVIEWER" | "PARTICIPANT" | (string & {});
  approved: boolean;
  /** Their vote: approved, changes requested, or none yet. */
  state?: "approved" | "changes_requested" | null | (string & {});
  participated_on?: string | null;
}

export type BitbucketPullRequestState = "OPEN" | "MERGED" | "DECLINED" | "SUPERSEDED";

export interface BitbucketPullRequest {
  id: number;
  title: string;
  state: BitbucketPullRequestState | (string & {});
  draft?: boolean;
  author?: BitbucketUserRef;
  source?: { branch?: { name: string }; repository?: { full_name: string; name?: string; uuid?: string } };
  destination?: { branch?: { name: string }; repository?: { full_name: string; name?: string; uuid?: string } };
  links?: { html?: BitbucketLink; self?: BitbucketLink };
  created_on?: string;
  updated_on?: string;
  comment_count?: number;
  task_count?: number;
  /** Lists leave these out unless asked for (`fields=+values.participants`); `reviewQueue` asks. */
  participants?: BitbucketParticipant[];
  reviewers?: BitbucketUserRef[];
}

/** Bitbucket's paging wrapper. */
export interface BitbucketPage<T> {
  values: T[];
  /** The next page's full address; absent on the last. */
  next?: string;
  previous?: string;
  page?: number;
  pagelen?: number;
  /** The total, when Bitbucket counts it (usually; the docs call it optional). */
  size?: number;
}
