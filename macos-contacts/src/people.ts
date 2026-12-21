// From contact records to people: the same person is often a record in iCloud and another in
// Google, so records that share a phone number or an email are one person here.

import { handleKey } from "./handle.js";
import type { Contact } from "./read.js";

export interface ContactIndex {
  /** The person an iMessage handle, a phone number in any format or an email belongs to. */
  lookup(handle: string): Contact | undefined;
  /** Everyone, merged, by name; people with no name last. */
  all: Contact[];
}

const keysOf = (c: Contact): string[] => [...c.phones.map((p) => p.key), ...c.emails.map((m) => m.key)];

/** A first and last name say more than one of them, that more than a nickname, and an organization least. */
const nameRank = (c: Contact): number => (c.firstName && c.lastName ? 4 : c.firstName || c.lastName ? 3 : c.nickname ? 2 : c.name ? 1 : 0);

/** Each key once, the first record's entry (and so its label) kept. */
function unique<T extends { key: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => !seen.has(item.key) && seen.add(item.key));
}

function merge(records: Contact[]): Contact {
  if (records.length === 1) return records[0];
  // The record with the fullest name names the person; the first given wins a tie and keeps its id.
  const named = records.reduce((best, c) => (nameRank(c) > nameRank(best) ? c : best));
  const first = (field: "firstName" | "lastName" | "nickname" | "organization"): string => named[field] || (records.find((c) => c[field])?.[field] ?? "");
  return {
    id: records[0].id,
    name: named.name,
    firstName: first("firstName"),
    lastName: first("lastName"),
    nickname: first("nickname"),
    organization: first("organization"),
    phones: unique(records.flatMap((c) => c.phones)),
    emails: unique(records.flatMap((c) => c.emails)),
  };
}

/**
 * An index over contacts for putting names on handles. Records that share a phone number or an
 * email (the same person in two accounts) merge into one person, who keeps the first record's
 * id, the fullest name, and every number and address once.
 *
 * ```ts
 * const people = contactIndex(readContacts(DatabaseSync).contacts);
 * people.lookup("+15125550101")?.name;   // "Jane Doe", whatever format Contacts keeps the number in
 * ```
 */
export function contactIndex(contacts: readonly Contact[]): ContactIndex {
  // Union-find over the records, joined through each key they share.
  const parent = contacts.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const owner = new Map<string, number>();
  contacts.forEach((contact, i) => {
    for (const key of keysOf(contact)) {
      const other = owner.get(key);
      if (other === undefined) owner.set(key, i);
      // The lower index stays the root, so a person's first record leads their group.
      else {
        const [a, b] = [find(other), find(i)];
        if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
      }
    }
  });

  const groups = new Map<number, Contact[]>();
  contacts.forEach((contact, i) => {
    const root = find(i);
    groups.set(root, [...(groups.get(root) ?? []), contact]);
  });

  const byKey = new Map<string, Contact>();
  const all: Contact[] = [];
  for (const records of groups.values()) {
    const person = merge(records);
    all.push(person);
    for (const key of keysOf(person)) byKey.set(key, person);
  }
  all.sort((a, b) => Number(!a.name) - Number(!b.name) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));

  return {
    lookup: (handle) => {
      const key = handleKey(handle);
      return key ? byKey.get(key) : undefined;
    },
    all,
  };
}
