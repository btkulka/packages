import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  apiPriority,
  countCompletion,
  displayPriority,
  dueAt,
  hasTodoistAuth,
  moveDue,
  restoreArgs,
  restoreDue,
  summarizeStats,
  taskUrl,
  TODOIST_ENV,
  todayIn,
  todoistFromEnv,
  type TodoistTask,
} from "./index.js";

test("dueAt: a day, a wall-clock time as written, a fixed instant in the time zone", () => {
  assert.deepEqual(dueAt({ date: "2026-12-17" }), { day: "2026-12-17" });
  assert.deepEqual(dueAt({ date: "2026-12-17T15:30:00" }, "Asia/Tokyo"), { day: "2026-12-17", time: "15:30" });
  assert.deepEqual(dueAt({ date: "2026-12-18", datetime: "2026-12-18T02:00:00Z" }, "America/Chicago"), { day: "2026-12-17", time: "20:00" });
  assert.deepEqual(dueAt({ date: "x", datetime: "2026-12-18T02:00:00+01:00" }, "UTC"), { day: "2026-12-18", time: "01:00" });
});

test("todayIn: the day in a zone", () => {
  const at = new Date("2026-12-18T03:00:00Z");
  assert.equal(todayIn("America/Chicago", at), "2026-12-17");
  assert.equal(todayIn("UTC", at), "2026-12-18");
});

test("moveDue: the time stays, a recurring task keeps its words, a bad day throws", () => {
  assert.deepEqual(moveDue("2026-12-20", null), { date: "2026-12-20" });
  assert.deepEqual(moveDue("2026-12-20", { date: "2026-12-17T09:15:00" }), { date: "2026-12-20T09:15:00" });
  assert.deepEqual(moveDue("2026-12-20", { date: "2026-12-17", string: "every fri", lang: "en", is_recurring: true }), {
    date: "2026-12-20",
    string: "every fri",
    lang: "en",
    is_recurring: true,
  });
  assert.throws(() => moveDue("20 Dec", null), RangeError);
});

test("restoreDue and restoreArgs: a task as item_add takes it back", () => {
  assert.deepEqual(restoreDue({ date: "2026-12-17", datetime: "2026-12-17T09:00:00Z", timezone: "UTC" }), { date: "2026-12-17T09:00:00Z", timezone: "UTC" });
  const t: TodoistTask = {
    id: "1",
    content: "Water plants",
    project_id: "p",
    section_id: "s",
    parent_id: "q",
    priority: 3,
    labels: ["home"],
    child_order: 2,
    due: { date: "2026-12-19", string: "every sat", lang: "en", is_recurring: true },
    deadline: { date: "2026-12-31", lang: "en" },
    duration: { amount: 15, unit: "minute" },
  };
  assert.deepEqual(restoreArgs(t), {
    content: "Water plants",
    description: "",
    labels: ["home"],
    priority: 3,
    due: { date: "2026-12-19", string: "every sat", lang: "en", is_recurring: true },
    deadline: { date: "2026-12-31" },
    duration: { amount: 15, unit: "minute" },
    child_order: 2,
  });
});

test("priorities: P1 is the API's 4, either way round", () => {
  assert.deepEqual([4, 3, 2, 1].map(displayPriority), [1, 2, 3, 4]);
  assert.equal(displayPriority(0), 4);
  assert.deepEqual([1, 2, 3, 4].map(apiPriority), [4, 3, 2, 1]);
  assert.throws(() => apiPriority(5), RangeError);
});

test("summarizeStats and countCompletion: oldest first, goals and streaks, one more done today", () => {
  const s = summarizeStats({
    completed_count: 100,
    days_items: [
      { date: "2026-12-17", total_completed: 3 },
      { date: "2026-12-16", total_completed: 5 },
    ],
    week_items: [{ from: "2026-12-14", to: "2026-12-20", total_completed: 8 }],
    goals: { daily_goal: 5, weekly_goal: 25, current_daily_streak: { count: 2 }, max_daily_streak: { count: 9 } },
    karma: 5000,
    karma_trend: "up",
  });
  assert.deepEqual(s.days, [
    { date: "2026-12-16", done: 5 },
    { date: "2026-12-17", done: 3 },
  ]);
  assert.equal(s.streak, 2);
  assert.equal(s.bestStreak, 9);
  const after = countCompletion(s, "2026-12-17");
  assert.equal(after.days[1]!.done, 4);
  assert.equal(after.weeks[0]!.done, 9);
  assert.equal(after.completedEver, 101);
  assert.equal(s.completedEver, 100);
});

test("taskUrl", () => {
  assert.equal(taskUrl("6X7"), "https://app.todoist.com/app/task/6X7");
});

test("the credential: TODOIST_API_TOKEN, trimmed; package.json's adapter names the same field and tests GET /user", () => {
  assert.deepEqual(todoistFromEnv({ TODOIST_API_TOKEN: " abc \n", OTHER: "y" }), { token: "abc" });
  assert.deepEqual(todoistFromEnv({ TODOIST_API_TOKEN: " " }), {});
  assert.equal(hasTodoistAuth({ token: "abc" }), true);
  assert.equal(hasTodoistAuth({ token: " " }), false);
  assert.equal(hasTodoistAuth({}), false);
  const cred = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")).benhaus.credential;
  assert.equal(cred.label, "Todoist");
  assert.deepEqual(Object.fromEntries(cred.fields.map((f: { name: string; env: string }) => [f.name, f.env])), TODOIST_ENV);
  assert.equal(cred.test.url, "https://api.todoist.com/api/v1/user");
  assert.equal(cred.test.headers.Authorization, "Bearer {token}");
  assert.deepEqual(cred.test.expect, [200]);
});
