import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { matchMentions, mentionAt, tagOf, tagWords } from "./mentions.js";
import type { Mention } from "./context.js";

const apps: Mention[] = [
  { id: "benhaus", name: "Benhäus" },
  { id: "gourmet-guru", name: "Gourmet Guru" },
  { id: "gallery", name: "Gallery" },
];
const task = (id: string, code: string | undefined, title: string): Mention => ({ id, name: code ? `${code} · ${title}` : title, words: code ? [code, title] : [title], tag: code ?? title, typed: true });
const tasks = [task("t1", "JRM-04", "Smart link live with Meta pixel"), task("t2", "JRM-06", "Confirm sound is searchable"), task("t3", "SL-1", "Jrm notes"), task("t4", undefined, "Smart home setup")];
const ids = (list: Mention[]) => list.map((m) => m.id);

describe("mentionAt", () => {
  it("reads the @ before the caret, a few words long, not an email's", () => {
    assert.deepEqual(mentionAt("fix @Gourmet G", 14), { start: 4, query: "Gourmet G" });
    assert.equal(mentionAt("mail ben@x", 10), undefined);
  });
});

describe("matchMentions", () => {
  it("ranks apps as before: name start, id start, a word's start, then inside", () => {
    assert.deepEqual(ids(matchMentions(apps, "g")), ["gallery", "gourmet-guru"]);
    assert.deepEqual(ids(matchMentions(apps, "guru")), ["gourmet-guru"]);
    assert.deepEqual(ids(matchMentions(apps, "benhaus")), ["benhaus"]);
  });

  it("lists the typed-only ones once something's typed", () => {
    assert.deepEqual(ids(matchMentions([...apps, ...tasks], "")), ["benhaus", "gallery", "gourmet-guru"]);
  });

  it("finds a task by its code before any found by title, in either case and part typed", () => {
    assert.deepEqual(ids(matchMentions(tasks, "JRM-04")), ["t1"]);
    assert.deepEqual(ids(matchMentions(tasks, "jrm-0")), ["t1", "t2"]);
    // t3's title starts with "Jrm", but codes come first.
    assert.deepEqual(ids(matchMentions(tasks, "jrm")), ["t1", "t2", "t3"]);
  });

  it("finds a task by its title, words and all", () => {
    assert.deepEqual(ids(matchMentions(tasks, "smart link")), ["t1"]);
    assert.deepEqual(ids(matchMentions(tasks, "smart")), ["t4", "t1"]);
    assert.deepEqual(ids(matchMentions(tasks, "searchable")), ["t2"]);
  });

  it("offers nothing once a whole tag and a space are typed", () => {
    assert.deepEqual(matchMentions(tasks, "JRM-04 "), []);
    assert.deepEqual(matchMentions(apps, "Gallery "), []);
  });
});

describe("tagOf and tagWords", () => {
  it("puts a task's code in the box, an app's name", () => {
    assert.equal(tagOf(tasks[0]), "JRM-04");
    assert.equal(tagOf(apps[1]), "Gourmet Guru");
  });

  it("stands out by an app's name and id, a task's words and tag", () => {
    assert.deepEqual(tagWords([apps[2], tasks[0]]), ["Gallery", "gallery", "JRM-04", "Smart link live with Meta pixel"]);
  });
});
