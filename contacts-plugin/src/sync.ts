// An app's side of its data on a contact: what to send Contacts and what to take back from it. Pure, so an app tests
// it without Benhäus. The app computes its whole data for a person on each pass (`local`); a view may have edited some
// keys in Contacts (`editable`). The base is the editable values as both sides last agreed them and the rev then:
// a key that differs from the base here was edited here; a rev that moved with a key that differs from the base there
// was edited in Contacts. Edited in Contacts only: taken here. Edited on both sides: this side's wins (as
// Benhäus's shared fields go). Then, when the data here differs from what Contacts holds, all of it is sent, with the
// rev it was planned against (Contacts refuses it if a view saved meanwhile, and the next pass plans again).

export interface AppDataBase<D> {
  values: Partial<D>;
  rev: number;
}

export interface AppDataPlan<D> {
  /** Editable keys to take into the app from Contacts. */
  pull: Partial<D>;
  /** The data to send (the local data with the pulled keys), or null when Contacts already holds it. */
  push: D | null;
  /** The rev the push is planned against (Contacts' current one), for its compare-and-set. */
  ifRev: number;
  /** The base to keep once it's settled, given the rev Contacts then holds. */
  base(rev: number): AppDataBase<D>;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export function planAppData<D extends Record<string, unknown>>(o: {
  local: D;
  editable: readonly (keyof D & string)[];
  base: AppDataBase<D> | null;
  remote: { data: Partial<D> | null; rev: number } | null;
}): AppDataPlan<D> {
  const pull: Partial<D> = {};
  const remote = o.remote;
  if (o.base && remote?.data && remote.rev !== o.base.rev) {
    for (const k of o.editable) {
      const mine = !same(o.local[k], o.base.values[k]);
      const theirs = k in remote.data && !same(remote.data[k], o.base.values[k]);
      if (theirs && !mine) pull[k] = remote.data[k] as D[typeof k];
    }
  }
  const next = { ...o.local, ...pull } as D;
  const push = same(next, remote?.data) ? null : next;
  const values = Object.fromEntries(o.editable.map((k) => [k, next[k]])) as Partial<D>;
  return { pull, push, ifRev: remote?.rev ?? 0, base: (rev) => ({ values, rev }) };
}
