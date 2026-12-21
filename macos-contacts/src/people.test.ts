import assert from "node:assert/strict";
import { test } from "node:test";
import { contactIndex } from "./people.js";
import { readContacts } from "./read.js";
import { driver, fakeHome, writeStore } from "./testing/stores.js";

test("records in different accounts that share a phone or an email are one person", (t) => {
  const home = fakeHome(t);
  // iCloud knows Jane by her number, Google by that number and her work email, Exchange only by the email.
  writeStore(home.account("a-icloud"), [
    { id: "I1:ABPerson", first: "Jane", phones: [["(512) 555-0101", "_$!<Mobile>!$_"]] },
    { id: "I2:ABPerson", first: "Sam", last: "Lee", phones: [["512-555-0177"]] },
  ]);
  writeStore(home.account("b-google"), [{ id: "G1:ABPerson", first: "Jane", last: "Doe", phones: [["+15125550101", "_$!<Work>!$_"]], emails: ["jane@work.example"] }]);
  writeStore(home.account("c-exchange"), [{ id: "E1:ABPerson", org: "Doe Consulting", emails: ["JANE@work.example", "billing@doe.example"] }]);

  const { contacts } = readContacts(driver, { home: home.dir });
  assert.equal(contacts.length, 4);
  const people = contactIndex(contacts);
  assert.deepEqual(
    people.all.map((p) => p.name),
    ["Jane Doe", "Sam Lee"],
  );

  const jane = people.lookup("+1 (512) 555-0101");
  assert.deepEqual(jane, {
    // The first record's id, the fullest name, and what the other records add.
    id: "I1:ABPerson",
    name: "Jane Doe",
    firstName: "Jane",
    lastName: "Doe",
    nickname: "",
    organization: "Doe Consulting",
    // One entry per number, with the label the first record gave it.
    phones: [{ number: "(512) 555-0101", label: "mobile", key: "5125550101" }],
    emails: [
      { address: "jane@work.example", key: "jane@work.example" },
      { address: "billing@doe.example", key: "billing@doe.example" },
    ],
  });
  // Every way of reaching her finds the same person, joined through the Google record.
  assert.equal(people.lookup("Jane@Work.example "), jane);
  assert.equal(people.lookup("billing@doe.example"), jane);
  assert.equal(people.lookup("512.555.0177")?.name, "Sam Lee");
});

test("lookup finds nobody for an unknown or empty handle", () => {
  const people = contactIndex([{ id: "1", name: "Jane", firstName: "Jane", lastName: "", nickname: "", organization: "", phones: [], emails: [{ address: "jane@example.com", key: "jane@example.com" }] }]);
  assert.equal(people.lookup("+15125550101"), undefined);
  assert.equal(people.lookup(""), undefined);
  assert.equal(people.lookup("jane@example.com")?.id, "1");
});

test("all is by name, ignoring case, with the nameless last", () => {
  const contact = (id: string, name: string, number: string) => ({ id, name, firstName: name, lastName: "", nickname: "", organization: "", phones: [{ number, label: "", key: number }], emails: [] });
  const people = contactIndex([contact("1", "", "5125550001"), contact("2", "zoe", "5125550002"), contact("3", "Adam", "5125550003"), contact("4", "bea", "5125550004")]);
  assert.deepEqual(
    people.all.map((p) => p.name),
    ["Adam", "bea", "zoe", ""],
  );
});

test("people with nothing in common stay apart, even with the same name", () => {
  const contact = (id: string, number: string) => ({ id, name: "Chris Park", firstName: "Chris", lastName: "Park", nickname: "", organization: "", phones: [{ number, label: "", key: number }], emails: [] });
  assert.equal(contactIndex([contact("1", "5125550001"), contact("2", "5125550002")]).all.length, 2);
});
