import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOUD_ID, SITE, fakeFetch, ok } from "./fake-fetch.test.js";
import { JiraError, jiraCloudId, jiraIssuesUrl, jiraIssueUrl, jiraSiteHost } from "./index.js";

test("jiraSiteHost: the host from whatever was pasted, lower-cased; blank for blank or unreadable", () => {
  assert.equal(jiraSiteHost("https://Foo.atlassian.net/jira/x"), "foo.atlassian.net");
  assert.equal(jiraSiteHost("foo.atlassian.net"), "foo.atlassian.net");
  assert.equal(jiraSiteHost(" foo.atlassian.net/ "), "foo.atlassian.net");
  assert.equal(jiraSiteHost("http://foo.atlassian.net/browse/HUB-1?x=1#y"), "foo.atlassian.net");
  assert.equal(jiraSiteHost("jira.example.com:8443/secure"), "jira.example.com:8443");
  assert.equal(jiraSiteHost(""), "");
  assert.equal(jiraSiteHost("   "), "");
  assert.equal(jiraSiteHost(undefined), "");
  assert.equal(jiraSiteHost(null), "");
  assert.equal(jiraSiteHost("https://"), "");
});

test("jiraIssuesUrl and jiraIssueUrl: Jira's issue search for a JQL query, and one issue's page", () => {
  assert.equal(
    jiraIssuesUrl("https://Foo.atlassian.net/", "assignee = currentUser() AND statusCategory != Done"),
    "https://foo.atlassian.net/issues/?jql=assignee%20%3D%20currentUser()%20AND%20statusCategory%20!%3D%20Done",
  );
  assert.equal(jiraIssuesUrl("", "x"), "");
  assert.equal(jiraIssueUrl(SITE, " HUB-12 "), `https://${SITE}/browse/HUB-12`);
  assert.equal(jiraIssueUrl(SITE, ""), "");
  assert.equal(jiraIssueUrl("", "HUB-1"), "");
});

test("jiraCloudId: GET /_edge/tenant_info on the site, no credentials; its cloudId", async () => {
  const { fetch, calls } = fakeFetch([ok({ cloudId: ` ${CLOUD_ID} ` })]);
  assert.equal(await jiraCloudId(`https://${SITE}/jira`, { fetch }), CLOUD_ID);
  assert.equal(calls[0]!.url, `https://${SITE}/_edge/tenant_info`);
  assert.equal(calls[0]!.method, "GET");
  assert.equal(calls[0]!.headers.Authorization, undefined);
});

test("jiraCloudId: a blank site, an answer without a cloudId, or an error is a JiraError", async () => {
  const { fetch, calls } = fakeFetch([ok({}), { status: 404, body: "Not found" }]);
  const blank = await jiraCloudId(" ", { fetch }).catch((e: unknown) => e);
  assert.ok(blank instanceof JiraError);
  assert.match(blank.message, /No Jira site/);
  assert.equal(calls.length, 0);

  const none = await jiraCloudId(SITE, { fetch }).catch((e: unknown) => e);
  assert.ok(none instanceof JiraError);
  assert.match(none.message, /without a cloudId/);

  const missing = await jiraCloudId(SITE, { fetch, attempts: 1 }).catch((e: unknown) => e);
  assert.ok(missing instanceof JiraError);
  assert.equal(missing.status, 404);
  assert.equal(missing.message, "Jira 404: Not found");

  const { fetch: down } = fakeFetch([new TypeError("getaddrinfo ENOTFOUND")]);
  const net = await jiraCloudId("nowhere.atlassian.net", { fetch: down, attempts: 1 }).catch((e: unknown) => e);
  assert.ok(net instanceof JiraError);
  assert.equal(net.kind, "network");
});
