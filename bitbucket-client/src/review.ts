// The review queue's rules: who's who (Bitbucket writes uuids with braces, and an account id is the
// same person), which pull requests wait on you, and a few repositories asked at a time.

import type { BitbucketPullRequest, BitbucketUserRef } from "./types.js";

/** Who someone is, by either id. */
export type BitbucketIdentity = Pick<BitbucketUserRef, "uuid" | "account_id">;

const bare = (uuid: string | undefined) => (uuid ?? "").trim().replace(/^\{|\}$/g, "").toLowerCase();

/** True when both name the same person: the uuid with or without braces, in any case, or the account id. */
export function sameUser(a: BitbucketIdentity | null | undefined, b: BitbucketIdentity | null | undefined): boolean {
  if (!a || !b) return false;
  if (a.uuid && b.uuid && bare(a.uuid) === bare(b.uuid)) return true;
  return Boolean(a.account_id && b.account_id && a.account_id === b.account_id);
}

/**
 * True when the pull request waits on `me`: it's open and not a draft, I'm a reviewer and not the
 * author, and I've neither approved nor requested changes. Whether I'm a reviewer is read from
 * `reviewers` and the participants' roles when the pull request has them (lists leave both out
 * unless asked for); without either it's taken as given, as in `reviewQueue`, which only asks
 * Bitbucket for pull requests I review.
 */
export function waitingOn(pr: BitbucketPullRequest, me: BitbucketIdentity): boolean {
  if (pr.state && pr.state !== "OPEN") return false;
  if (pr.draft) return false;
  if (sameUser(pr.author, me)) return false;
  const participants = pr.participants ?? [];
  if (pr.reviewers || pr.participants) {
    const reviewer = (pr.reviewers ?? []).some((r) => sameUser(r, me)) || participants.some((p) => p.role === "REVIEWER" && sameUser(p.user, me));
    if (!reviewer) return false;
  }
  return !participants.some((p) => sameUser(p.user, me) && (p.approved || p.state === "approved" || p.state === "changes_requested"));
}

/** Runs `fn` over `items`, at most `limit` at a time. A rejection rejects the whole (the rest carry on unwatched). */
export async function eachLimited<T>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      await fn(items[i]!, i);
    }
  };
  const n = Math.min(Math.max(1, Math.floor(limit) || 1), items.length);
  await Promise.all(Array.from({ length: n }, worker));
}
