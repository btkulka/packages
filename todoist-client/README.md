# @btkulka/todoist-client

Todoist's API v1 for Ben's apps. Pass in a personal API token and you get:

- the Sync endpoint: a sync token, commands with uuids and temp ids, and how each command went;
- Quick Add, the productivity stats, a task's comments, who the token is, and any other call.

The client is stateless. For an app that wants one, it can also keep an in-memory copy of the account by sync token. It is built on `@btkulka/http-kit`, has a Benhäus credential adapter (`todoist`), and is browser-safe (no `node:*` imports, no `Buffer`).

It was lifted from Benhäus's `src/main/todoist.ts` and `todoistArchive.ts`. The Todoist page itself stays in Benhäus: tasks shaped for the page, verticals, the archive file, Claude hand-offs, and Ben's error wording.

```json
"dependencies": { "@btkulka/todoist-client": "file:../packages/todoist-client" }
```

```ts
import { createTodoistClient, createTodoistCopy, syncCopy, dropTask } from "@btkulka/todoist-client";

const todoist = createTodoistClient({ token: secrets.get("todoist") });
const copy = createTodoistCopy();                       // items, projects, sections, labels by id
await syncCopy(todoist, copy);                          // everything the first time, then only what changed
const r = await syncCopy(todoist, copy, {
  commands: [{ type: "item_close", args: { id } }],
  after: (c, res) => dropTask(c, res.reply, id),        // only when every command went through
});
if (r.refused) throw r.refused;                         // TodoistCommandError: status 404 when the task is gone
const task = await todoist.quickAdd("Call mum tomorrow 5pm #Home p1");
```

## API

```ts
createTodoistClient({ token, fetch?, baseUrl?, timeoutMs?, attempts?: 3, baseDelayMs?: 1000, uuid? }): TodoistClient

client.sync({ syncToken?: "*", resourceTypes?: [items, projects, sections, labels], commands?, signal? }): Promise<SyncResult>
  // SyncResult { reply, syncToken, fullSync, results: { command, ok, error?, id? }[], refused?, tempIdMapping }
client.commands(commands, { signal?, throwOnRefusal?: true }): Promise<SyncResult>     // no resources read
client.quickAdd(text, { note?, reminder?, autoReminder?, meta?, signal? }): Promise<TodoistTask>
client.productivityStats(): Promise<TodoistStatsReply>
client.comments(taskId, { projectId?, skipDeleted?: true }): Promise<TodoistComment[]>   // every page
client.user(): Promise<TodoistUser>
client.request<T>(method, path, body?, { query?, signal? }): Promise<T>

createTodoistCopy(resourceTypes?): TodoistCopy      // { syncToken, items, projects, sections, labels, apply(reply), reset(), inTurn(fn) }
syncCopy(client, copy, { commands?, after?, signal? }): Promise<SyncResult>
dropTask(copy, reply, id); taskFamily(items, id): TodoistTask[]; projectOrder; sectionOrder

dueAt(due, timeZone?): { day, time? }; todayIn(timeZone?, now?); moveDue(day, due, timeZone?)
restoreDue(due); restoreArgs(task)                  // item_add's args for a task as it was (archive → restore)
displayPriority(api) → 1..4; apiPriority(p1to4) → 4..1
summarizeStats(reply): TodoistStatsSummary          // Benhäus's TodoistStats shape
countCompletion(summary, today); taskUrl(id)

TodoistError (why, errorTag, errorCode, errorExtra, status, kind) ⊃ TodoistAuthError (no token, 401, 403), TodoistCommandError (command)
isTodoistError(err, status?)
TODOIST_ENV = { token: "TODOIST_API_TOKEN" }; todoistFromEnv(env); hasTodoistAuth(fields)
```

- **Retries.** A 429 waits out Retry-After. A 5xx, a timeout or a dropped connection backs off, up to `attempts`. Syncs are retried because Todoist drops a command whose uuid it has already seen. A command with no `sync_status` (seen before) counts as done. Quick Add and any `request("POST")` are tried once.
- **A refused command doesn't throw from `sync`.** What did change is in the reply and in the copy. `refused` is the first refusal: `status` is 404 for `*_NOT_FOUND`, else Todoist's `http_code`, else 400. `why` is Todoist's explanation.
- **The copy.** A full sync replaces only the resources it carries. A delta drops tasks that are checked or deleted, and projects or sections that are archived or deleted. `inTurn` runs one sync at a time per copy, as Benhäus's `inTurn` did, and a failed one doesn't block the next.
- **Time zones are the caller's.** `dueAt` and `todayIn` take one, default this runtime's. Benhäus passes `zone()`.

## Moving Benhäus onto it (`src/main/todoist.ts`)

| Was | Now | Differences |
|---|---|---|
| `API`, `get`, `failed` | `client.request`, `TodoistError` | `err.why` and `err.status` are what `writeError` read. 401/403 is `TodoistAuthError`. Timeouts are `kind: "timeout"`. Match on `kind` instead of the `offline()` regex. |
| `Store`, `applySync`, `inTurn`, `pull` | `createTodoistCopy`, `syncCopy` | Keep one copy per token (`store?.token !== token` stays in Benhäus). `pull`'s `after` is `syncCopy`'s `after`. `{ refused, reply }` are `r.refused`, `r.reply`. |
| `randomUUID()` per command | automatic | Pass `uuid` for tests. |
| `refusal(e)` | `TodoistCommandError` | 404 now also covers PROJECT_NOT_FOUND and other `*_NOT_FOUND` tags. Otherwise Todoist's `http_code` (it was always 400). |
| `drop`, `family` | `dropTask`, `taskFamily` | none |
| `projectOrder`, `sectionOrder`, `byKey` | same names | none |
| `dueAt` (zone from config) | `dueAt(due, zone())` | none |
| `dayDue` | `moveDue(day, due, zone())` | Throws a `RangeError`. Benhäus words it. |
| `dueBack`, `addArgs` | `restoreDue`, `restoreArgs` | none |
| `statsOf`, `counted` | `summarizeStats`, `countCompletion` | `countCompletion` returns a new summary. The `stats.at = 0` part stays in Benhäus. |
| `5 - priority` (both ways) | `displayPriority`, `apiPriority` | `apiPriority` throws a `RangeError` for anything other than 1 to 4. |
| `fetch(API/tasks/quick)` in `addTask` | `client.quickAdd(words)` | It tidies the whitespace itself. Run it in `copy.inTurn` as before. |
| `get("/tasks/completed/stats")` | `client.productivityStats()` | none |
| `commentsOf` (todoist.ts), `ArchivedComment` (todoistArchive.ts) | `client.comments(id)`, `TodoistComment` | none |
| `RawTask`, `RawProject`, `RawSection`, `RawLabel`, `RawStats`, `SyncCommand`, `SyncReply`, `SyncError` | `TodoistTask`, `TodoistProject`, `TodoistSection`, `TodoistLabel`, `TodoistStatsReply`, `TodoistCommand`, `TodoistSyncReply`, `TodoistCommandFailure` | The types are open (`[key: string]: unknown`). |
| `secrets.get("todoist")` | unchanged, or the `todoist` credential (`TODOIST_API_TOKEN`) | Benhäus keeps its own secret. The adapter is for other apps and Settings › Credentials. |

These stay in Benhäus: `toTask`, `pageOf`, `projectVertical`, `updateArgs` (effort labels), `placeArgs`, `restoreTask`'s placement, `settleArchive`, all of `todoistArchive.ts` except the comment type, the caches (`CACHE_MS`, `STATS_MS`), and the Claude hand-offs.

## Tests

`npm test`: 27 tests on `node:test` against a fake fetch. Nothing calls Todoist.
