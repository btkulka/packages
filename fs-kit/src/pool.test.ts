import assert from "node:assert/strict";
import { test } from "node:test";
import { createPool, mapLimit } from "./index.js";

const tick = (ms = 1) => new Promise((r) => setTimeout(r, ms));

test("mapLimit: input order, never more than `limit` at once, the index handed in", async () => {
  let running = 0;
  let most = 0;
  const out = await mapLimit([5, 1, 4, 2, 3], 2, async (x, i) => {
    running++;
    most = Math.max(most, running);
    await tick(x * 2);
    running--;
    return `${i}:${x * 10}`;
  });
  assert.deepEqual(out, ["0:50", "1:10", "2:40", "3:20", "4:30"]);
  assert.equal(most, 2);
});

test("mapLimit: empty, a silly limit (at least one runs), any iterable, sync functions", async () => {
  assert.deepEqual(await mapLimit([], 4, async () => 1), []);
  assert.deepEqual(await mapLimit(new Set([1, 2]), 0, (x) => x + 1), [2, 3]);
  assert.deepEqual(await mapLimit([1, 2, 3], Number.NaN, (x) => x), [1, 2, 3]);
});

test("mapLimit: onResult as each finishes, in finishing order", async () => {
  const seen: number[] = [];
  await mapLimit([30, 1, 10], 3, async (x) => (await tick(x), x), { onResult: (r) => seen.push(r) });
  assert.deepEqual(seen, [1, 10, 30]);
});

test("mapLimit: without onError the first throw rejects and nothing new starts", async () => {
  const started: number[] = [];
  await assert.rejects(
    mapLimit([1, 2, 3, 4, 5, 6], 2, async (x) => {
      started.push(x);
      await tick();
      if (x === 2) throw new Error("two");
      return x;
    }),
    /two/,
  );
  await tick(20);
  assert.ok(started.length <= 3, `started ${started}`);
});

test("mapLimit: with onError a throw is handed over, its slot undefined, and the rest go on", async () => {
  const errors: string[] = [];
  const out = await mapLimit(
    ["a", "b", "c"],
    2,
    async (x) => {
      if (x === "b") throw new Error("bad b");
      return x.toUpperCase();
    },
    { onError: (e, item, i) => errors.push(`${item}@${i}:${(e as Error).message}`) },
  );
  assert.deepEqual(out, ["A", undefined, "C"]);
  assert.deepEqual(errors, ["b@1:bad b"]);
});

test("mapLimit: shouldStop and an aborted signal stop new starts and resolve with what finished", async () => {
  let done = 0;
  const out = await mapLimit([1, 2, 3, 4, 5], 1, async (x) => (done++, x), { shouldStop: () => done >= 2 });
  assert.deepEqual(out, [1, 2, undefined, undefined, undefined]);
  const ac = new AbortController();
  const out2 = await mapLimit([1, 2, 3], 1, async (x) => (x === 1 && ac.abort(), x), { signal: ac.signal });
  assert.deepEqual(out2, [1, undefined, undefined]);
});

test("createPool: one budget for mixed work, active and pending counted, failures passed through", async () => {
  const pool = createPool(2);
  let running = 0;
  let most = 0;
  const job = (v: number) => async () => {
    running++;
    most = Math.max(most, running);
    await tick(3);
    running--;
    return v;
  };
  const all = [pool.run(job(1)), pool.run(job(2)), pool.run(job(3)), pool.run(() => 4)];
  assert.equal(pool.active, 2);
  assert.equal(pool.pending, 2);
  assert.deepEqual(await Promise.all(all), [1, 2, 3, 4]);
  assert.equal(most, 2);
  await assert.rejects(
    pool.run(() => {
      throw new Error("nope");
    }),
    /nope/,
  );
  assert.equal(pool.active, 0);
  assert.equal(pool.pending, 0);
});
