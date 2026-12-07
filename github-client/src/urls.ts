// github.com addresses for what the client counts, so a tile can open the same list in a browser.

/** github.com. GitHub Enterprise Server is `https://<host>`. */
export const GITHUB_WEB_URL = "https://github.com";

export interface GitHubSearchUrlOptions {
  /** The site. Default https://github.com */
  web?: string;
  /** Put in place of `@me`, since the web's search pages may not take it. */
  login?: string;
}

const trimSlash = (s: string) => s.replace(/\/+$/, "");

/** A pull request search: `is:pr`, `is:pull-request` or `type:pr`. */
const isPrQuery = (q: string) => /(^|\s)(is|type):(pr|pull-request)(\s|$)/i.test(q);

/**
 * The github.com page for an issue search: `is:pr` searches go to `<web>/pulls?q=…`, the rest to
 * `<web>/search?q=…&type=issues`. With `login`, every `@me` becomes that login.
 */
export function githubSearchUrl(q: string, o: GitHubSearchUrlOptions = {}): string {
  const web = trimSlash(o.web ?? GITHUB_WEB_URL);
  const login = o.login?.trim();
  const query = (login ? q.replace(/@me\b/g, login) : q).trim();
  if (isPrQuery(query)) return `${web}/pulls?${new URLSearchParams({ q: query })}`;
  return `${web}/search?${new URLSearchParams({ q: query, type: "issues" })}`;
}

/** The notifications inbox: `<web>/notifications`. */
export function githubNotificationsUrl(web: string = GITHUB_WEB_URL): string {
  return `${trimSlash(web)}/notifications`;
}

/**
 * The site for an API address: https://api.github.com → https://github.com, and a GitHub Enterprise Server's
 * `https://<host>/api/v3` → `https://<host>`.
 */
export function githubWebUrl(apiBaseUrl?: string): string {
  if (!apiBaseUrl) return GITHUB_WEB_URL;
  const base = trimSlash(apiBaseUrl);
  if (/^https?:\/\/api\.github\.com$/i.test(base)) return GITHUB_WEB_URL;
  return base.replace(/\/api\/v3$/i, "");
}
