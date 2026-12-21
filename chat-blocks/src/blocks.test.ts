import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, answerFor, checkSpec, dayWords, expiredOutcome, isAudioRef, isDisplayKind, outcomeOf, outcomeText, pickWords, readOutcome, settled, shownOutcome, type BlockSpec, type ChatBlock } from "./blocks.js";

const pick: BlockSpec = checkSpec({ kind: "pick", title: "Which harbor?", props: { images: ["D:\\a.png", { ref: "D:\\b.png", alt: "the misty harbor" }, { path: "data:image/png;base64,AA", alt: "inline" }] } });

test("checkSpec tidies a pick's images and refuses a bad spec in words Claude can act on", () => {
  assert.deepEqual(pick.props, { images: [{ ref: "D:\\a.png" }, { ref: "D:\\b.png", alt: "the misty harbor" }, { ref: "data:image/png;base64,AA", alt: "inline" }] });
  assert.throws(() => checkSpec({ kind: "pick", props: { images: [] } }), /images: give at least one/);
  assert.throws(() => checkSpec({ kind: "choice", props: { options: [{}] } }), /options\[0\]: needs a label/);
  assert.throws(() => checkSpec({ kind: "form", props: { fields: [{ name: "x", type: "select" }] } }), /a select needs options/);
  assert.throws(() => checkSpec({ kind: "ui://gallery/picker" }), /say which app/);
  assert.throws(() => checkSpec({ kind: "pick me!" }), /not a kind/);
  assert.throws(() => checkSpec({}), /needs a kind/);
  assert.deepEqual(checkSpec({ kind: "ui://gallery/picker", app: "gallery", props: { n: 1 } }), { kind: "ui://gallery/picker", app: "gallery", props: { n: 1 } });
});

test("a pick says what was picked the way the carousel always has, without a data: address", () => {
  assert.equal(answerFor(pick, { value: 1 }).said, "Picked 2 of 3: the misty harbor (D:\\b.png)");
  assert.deepEqual(answerFor(pick, { value: { index: 1 } }).value, { index: 1, ref: "D:\\b.png", alt: "the misty harbor" });
  assert.equal(answerFor(pick, { value: 2 }).said, "Picked 3 of 3: inline");
  assert.throws(() => answerFor(pick, { value: 5 }), /No image 6/);
  assert.equal(pickWords([{ ref: "x.png" }], 0), "Picked 1 of 1 (x.png)");
});

test("a multi pick answers a list", () => {
  const multi = checkSpec({ kind: "pick", props: { multi: true, images: [{ ref: "a.png", alt: "A" }, { ref: "b.png" }] } });
  const a = answerFor(multi, { value: [0, 1] });
  assert.deepEqual(a.value, [{ index: 0, ref: "a.png", alt: "A" }, { index: 1, ref: "b.png" }]);
  assert.equal(a.said, "Picked 1, 2 of 2: A (a.png); #2 (b.png)");
});

test("a grouped pick answers one entry per group, skipped ones said as skipped", () => {
  const g = checkSpec({
    kind: "pick",
    props: {
      groups: [
        { label: "Chair", images: [{ ref: "c1.png", alt: "oak" }, { ref: "c2.png", alt: "steel" }] },
        { label: "Lamp", images: ["l1.png", "l2.png"] },
        { title: "Rugs", multi: true, images: ["r1.png", "r2.png", "r3.png"] },
      ],
    },
  });
  assert.equal((g.props!.groups as { label: string }[])[2].label, "Rugs");
  const a = answerFor(g, { value: [1, null, [0, 2]] });
  assert.deepEqual(a.value, [
    { group: "Chair", index: 1, ref: "c2.png", alt: "steel" },
    { group: "Lamp", skipped: true },
    { group: "Rugs", picks: [{ index: 0, ref: "r1.png" }, { index: 2, ref: "r3.png" }] },
  ]);
  assert.equal(a.said, "Chair: picked 2 of 2: steel (c2.png)\nLamp: skipped\nRugs: picked 1 of 3 (r1.png); picked 3 of 3 (r3.png)");
  assert.throws(() => answerFor(g, { value: [null, null, []] }), /at least one group/);
  assert.throws(() => answerFor(g, { value: [0] }), /one entry per group \(3\)/);
  assert.throws(() => answerFor(g, { value: [[0, 1], null, null] }), /Chair: pick one/);
});

test("choice, confirm, form and questions check their values and say them", () => {
  const choice = checkSpec({ kind: "choice", props: { options: ["Red", { label: "Blue", description: "calmer" }] } });
  assert.deepEqual(answerFor(choice, { value: "Blue" }), { value: "Blue", said: 'Chose "Blue"' });
  assert.deepEqual(answerFor(choice, { value: 0 }), { value: "Red", said: 'Chose "Red"' });
  assert.throws(() => answerFor(choice, { value: "Green" }), /isn't one of the options/);
  const many = checkSpec({ kind: "choice", props: { multi: true, options: ["a", "b", "c"] } });
  assert.deepEqual(answerFor(many, { value: ["a", "c"] }), { value: ["a", "c"], said: 'Chose "a", "c"' });

  const confirm = checkSpec({ kind: "confirm", props: { yes: "Delete them", danger: true } });
  assert.deepEqual(answerFor(confirm, { value: true }), { value: true, said: 'Yes: "Delete them"' });
  assert.deepEqual(answerFor(confirm, { value: false }), { value: false, said: 'No: "No"' });
  assert.throws(() => answerFor(confirm, { value: "yes" }), /true or false/);

  const form = checkSpec({ kind: "form", props: { fields: [{ name: "title", required: true }, { name: "count", type: "number" }, { name: "pub", type: "checkbox", label: "Publish" }, { name: "size", type: "select", options: ["S", "M"] }] } });
  assert.deepEqual(answerFor(form, { value: { title: "Hi", count: "3", pub: true, size: "M" } }), { value: { title: "Hi", count: 3, pub: true, size: "M" }, said: "title: Hi; count: 3; Publish: true; size: M" });
  assert.throws(() => answerFor(form, { value: { count: 2 } }), /title is needed/);
  assert.throws(() => answerFor(form, { value: { title: "x", count: "lots" } }), /count has to be a number/);
  assert.throws(() => answerFor(form, { value: { title: "x", size: "XL" } }), /isn't one of its choices/);

  const qs = checkSpec({ kind: "questions", props: { questions: [{ question: "Which library?", header: "Library", options: ["date-fns", "dayjs"] }, { question: "Which parts?", multiSelect: true, options: ["a", "b"] }] } });
  assert.deepEqual(answerFor(qs, { value: { "Which library?": "dayjs", "Which parts?": ["a", "b"] } }), {
    value: { "Which library?": "dayjs", "Which parts?": "a, b" },
    said: "Which library? → dayjs\nWhich parts? → a, b",
  });
});

test("words typed in the chat's box answer any block", () => {
  assert.deepEqual(answerFor(pick, { text: " neither, make a new one " }), { text: "neither, make a new one", said: 'Answered in words instead: "neither, make a new one"' });
  assert.throws(() => answerFor(pick, {}), /a value or words/);
});

test("an app page's answer is its value, said in its own words", () => {
  const app = checkSpec({ kind: "ui://gallery/picker", app: "gallery" });
  assert.deepEqual(answerFor(app, { value: { ids: [3] }, text: "Picked #3" }), { value: { ids: [3] }, text: "Picked #3", said: "Picked #3" });
  assert.deepEqual(answerFor(app, { value: { ids: [3] } }), { value: { ids: [3] }, said: 'Answered: {"ids":[3]}' });
});

test("outcomes go to Claude as JSON and read back onto the block", () => {
  const a = answerFor(pick, { value: 1 });
  const text = outcomeText(outcomeOf(a));
  assert.deepEqual(JSON.parse(text), { answered: true, value: { index: 1, ref: "D:\\b.png", alt: "the misty harbor" }, said: "Picked 2 of 3: the misty harbor (D:\\b.png)" });
  const block: ChatBlock = { ...pick, id: "toolu_1", state: "waiting" };
  assert.deepEqual(settled(block, readOutcome(text)!), { ...block, state: "answered", reason: undefined, answer: { value: a.value, said: a.said } });
  const gone = readOutcome(outcomeText(expiredOutcome("Ben stopped the turn.")))!;
  assert.deepEqual(settled(block, gone), { ...block, state: "expired", reason: "Ben stopped the turn.", answer: undefined });
  assert.equal(readOutcome("Picked 2 of 3"), undefined);
  // Put up to look at: nothing to answer, read back as shown.
  assert.deepEqual(settled(block, readOutcome(outcomeText(shownOutcome))!), { ...block, state: "shown", reason: undefined, answer: undefined });
  assert.equal(readOutcome('{"other": true}'), undefined);
  assert.equal(readOutcome("{nope"), undefined);
});

test("every choice and question ends with an Other that takes words, said as Other: …", () => {
  const choice = checkSpec({ kind: "choice", props: { options: ["Red", "Other (I'll describe it)", "Blue"] } });
  const labels = (choice.props!.options as { label: string; other?: true }[]).map((o) => `${o.label}${o.other ? "*" : ""}`);
  assert.deepEqual(labels, ["Red", "Blue", "Other (I'll describe it)*"]);
  assert.deepEqual(answerFor(choice, { value: { other: " make it teal " } }), { value: "Other: make it teal", said: 'Chose "Other: make it teal"' });
  assert.deepEqual(answerFor(choice, { value: "other: teal" }).value, "Other: teal");
  assert.throws(() => answerFor(choice, { value: "Other (I'll describe it)" }), /Say what Other is/);
  assert.throws(() => answerFor(choice, { value: { other: "  " } }), /Say what Other is/);
  const added = checkSpec({ kind: "choice", props: { multi: true, options: ["a", "b"] } });
  assert.deepEqual((added.props!.options as { label: string }[]).map((o) => o.label), ["a", "b", "Other"]);
  assert.deepEqual(answerFor(added, { value: ["a", { other: "c" }] }), { value: ["a", "Other: c"], said: 'Chose "a", "Other: c"' });
  const none = checkSpec({ kind: "choice", props: { other: false, options: ["a", "Other"] } });
  assert.deepEqual((none.props!.options as { label: string }[]).map((o) => o.label), ["a"]);
  assert.throws(() => answerFor(none, { value: { other: "c" } }), /no Other/);
  const qs = checkSpec({ kind: "questions", props: { questions: [{ question: "Which?", options: ["x", "y"] }] } });
  assert.deepEqual(((qs.props!.questions as { options: { label: string }[] }[])[0].options).map((o) => o.label), ["x", "y", "Other"]);
  const form = checkSpec({ kind: "form", props: { fields: [{ name: "size", type: "select", options: ["S", "Other"] }] } });
  assert.deepEqual(answerFor(form, { value: { size: { other: "XL" } } }).value, { size: "Other: XL" });
  assert.throws(() => answerFor(form, { value: { size: "Other" } }), /say what Other is/);
});

test("a tally checks its numbers and says each with its unit and the change from last time", () => {
  const t = checkSpec({ kind: "tally", props: { rows: [{ name: "w1", group: "Set 1", label: "Weight", unit: "lb", last: 180, step: 5, min: 0 }, { name: "r1", group: "Set 1", label: "Reps", last: 8 }, { name: "drinks", label: "Drinks", target: 10, value: "2" }] } });
  assert.equal((t.props!.rows as { value?: number }[])[2].value, 2);
  const a = answerFor(t, { value: { w1: 185, r1: 8, drinks: "3" } });
  assert.deepEqual(a.value, { w1: 185, r1: 8, drinks: 3 });
  assert.equal(a.said, "Set 1 · Weight: 185 lb (+5 from 180); Set 1 · Reps: 8; Drinks: 3 of 10");
  assert.equal(answerFor(t, { value: { w1: 172.5 } }).said, "Set 1 · Weight: 172.5 lb (-7.5 from 180)");
  assert.throws(() => answerFor(t, { value: { w1: -5 } }), /at least 0/);
  assert.throws(() => answerFor(t, { value: {} }), /at least one number/);
  assert.throws(() => checkSpec({ kind: "tally", props: { rows: [{ name: "a" }, { name: "a" }] } }), /two are named a/);
  assert.throws(() => checkSpec({ kind: "tally", props: { rows: [{ name: "a", step: 0 }] } }), /more than 0/);
});

test("a when block picks days (and a time) in its range, on the days allowed, and says them", () => {
  const w = checkSpec({ kind: "when", props: { from: "2026-11-30", to: "2026-12-27", days: [5], marks: [{ date: "2026-12-11", label: "Busy", off: true }, { date: "2026-12-04", tone: "good", label: "Drop" }] } });
  assert.deepEqual(answerFor(w, { value: "2026-12-04" }), { value: "2026-12-04", said: "Chose Fri Dec 4" });
  assert.throws(() => answerFor(w, { value: "2026-12-03" }), /isn't one of the days/);
  assert.throws(() => answerFor(w, { value: "2026-12-11" }), /can't be picked/);
  assert.throws(() => answerFor(w, { value: "2027-01-01" }), /after the last day/);
  const t = checkSpec({ kind: "when", props: { times: ["7:00", "18:30"], multi: true } });
  assert.deepEqual((t.props as { times: string[] }).times, ["07:00", "18:30"]);
  const a = answerFor(t, { value: [{ date: "2026-12-03", time: "18:30" }, { date: "2026-12-01", time: "07:00" }] });
  assert.equal(a.said, "Chose 2 days: Tue Dec 1 at 7:00 AM, Thu Dec 3 at 6:30 PM");
  assert.throws(() => answerFor(t, { value: ["2026-12-01"] }), /pick a time too/);
  assert.throws(() => checkSpec({ kind: "when", props: { from: "2026-01-01", to: "2026-06-01" } }), /at most 93 days/);
  assert.throws(() => checkSpec({ kind: "when", props: { times: ["25:00"] } }), /HH:MM/);
});

test("stats take tiles, bars and a heatmap, are only to look at, and refuse an answer", () => {
  const s = checkSpec({ kind: "stats", props: { tiles: [{ label: "Streak", value: 12, unit: "days", delta: 2, spark: [1, 2, "3"] }], heatmap: { days: [{ date: "2026-11-01", value: 1 }, { date: "2026-11-20", value: 3 }] }, bars: [{ label: "Mon", value: 3 }] } });
  assert.deepEqual((s.props!.tiles as unknown[])[0], { label: "Streak", value: 12, unit: "days", delta: 2, spark: [1, 2, 3] });
  assert.deepEqual(s.props!.heatmap, { days: { "2026-11-01": 1, "2026-11-20": 3 }, from: "2026-11-01", to: "2026-11-20" });
  assert.deepEqual(s.props!.bars, { items: [{ label: "Mon", value: 3 }] });
  assert.ok(isDisplayKind("stats") && !isDisplayKind("tally"));
  assert.throws(() => answerFor(s, { value: 1 }), /only to look at/);
  assert.throws(() => checkSpec({ kind: "stats", props: {} }), /tiles, bars or a heatmap/);
  assert.equal(dayWords("2027-01-01", 2026), "Fri Jan 1, 2027");
  assert.equal(addDays("2026-11-30", 2), "2026-12-02");
});

test("a pick can offer audio files, under `audio` or among its images, and answers the same way", () => {
  const spec = checkSpec({ kind: "pick", props: { audio: [{ ref: "D:\sfx\a.mp3", alt: "soft" }, "D:\sfx\b.wav"] } });
  assert.deepEqual(spec.props, { images: [{ ref: "D:\sfx\a.mp3", alt: "soft" }, { ref: "D:\sfx\b.wav" }] });
  assert.equal(answerFor(spec, { value: 0 }).said, "Picked 1 of 2: soft (D:\sfx\a.mp3)");
  const grouped = checkSpec({ kind: "pick", props: { groups: [{ label: "Lock", audio: ["l1.mp3", "l2.mp3"] }] } });
  assert.deepEqual((grouped.props as { groups: { images: unknown[] }[] }).groups[0].images, [{ ref: "l1.mp3" }, { ref: "l2.mp3" }]);
  assert.throws(() => checkSpec({ kind: "pick", props: { audio: [] } }), /audio: give at least one/);
});

test("isAudioRef goes by the file's ending, a query allowed", () => {
  for (const ok of ["a.mp3", "D:/x/y.WAV", "https://x.test/a.ogg?v=2", "file:///c/a.m4a", "a.opus"]) assert.ok(isAudioRef(ok), ok);
  for (const no of ["a.png", "mp3", "a.mp3.txt", "https://x.test/a"]) assert.ok(!isAudioRef(no), no);
});
