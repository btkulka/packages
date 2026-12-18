// Bounded concurrency: run async work over a list with at most `limit` in flight (mapLimit), or share one budget
// across mixed work (createPool). No Node APIs, so it would run anywhere; it lives here because the apps that
// fan out over files and repos are the ones that wanted it.

export interface MapLimitOptions<T, R> {
  /** Called as each item finishes, in the order they finish (results still come back in input order). */
  onResult?: (result: R, item: T, index: number) => void;
  /**
   * Given, a throwing item is handed here and its slot is left undefined, and the rest go on. Without it, the
   * first throw rejects mapLimit and nothing new is started (items already running finish on their own).
   */
  onError?: (error: unknown, item: T, index: number) => void;
  /** Checked before each item starts: true stops starting new ones, and mapLimit resolves with what finished. */
  shouldStop?: () => boolean;
  /** Aborting it stops starting new items, as shouldStop does; mapLimit resolves with what finished. */
  signal?: AbortSignal;
}

/**
 * `fn` over `items`, at most `limit` at a time (at least 1), results in input order like Promise.all. Items not
 * started because of shouldStop or signal, and items that threw with onError given, are undefined in the result.
 */
export async function mapLimit<T, R>(
  items: Iterable<T> | ArrayLike<T>,
  limit: number,
  fn: (item: T, index: number) => Promise<R> | R,
  options: MapLimitOptions<T, R> = {},
): Promise<R[]> {
  const list = Array.from(items);
  const out: R[] = new Array<R>(list.length).fill(undefined as R);
  if (!list.length) return out;
  const workers = Math.max(1, Math.min(Math.floor(Number(limit)) || 1, list.length));
  const { onResult, onError, shouldStop, signal } = options;
  let next = 0;
  let failed = false;
  const worker = async () => {
    for (;;) {
      if (failed || signal?.aborted || shouldStop?.()) return;
      const index = next++;
      if (index >= list.length) return;
      const item = list[index]!;
      try {
        const r = await fn(item, index);
        out[index] = r;
        onResult?.(r, item, index);
      } catch (e) {
        if (!onError) {
          failed = true;
          throw e;
        }
        onError(e, item, index);
      }
    }
  };
  await Promise.all(Array.from({ length: workers }, worker));
  return out;
}

export interface Pool {
  /** Runs `fn` once a slot is free; resolves or rejects with it. */
  run<T>(fn: () => Promise<T> | T): Promise<T>;
  /** Running now. */
  readonly active: number;
  /** Waiting for a slot. */
  readonly pending: number;
}

/** One concurrency budget shared by any work handed to `run`: at most `limit` (at least 1) at a time, first come first served. */
export function createPool(limit: number): Pool {
  const max = Math.max(1, Math.floor(Number(limit)) || 1);
  let active = 0;
  const queue: { fn: () => unknown; resolve: (v: unknown) => void; reject: (e: unknown) => void }[] = [];
  const pump = () => {
    while (active < max && queue.length) {
      const { fn, resolve, reject } = queue.shift()!;
      active++;
      Promise.resolve()
        .then(fn)
        .then(resolve, reject)
        .finally(() => {
          active--;
          pump();
        });
    }
  };
  return {
    run<T>(fn: () => Promise<T> | T): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        queue.push({ fn, resolve: resolve as (v: unknown) => void, reject });
        pump();
      });
    },
    get active() {
      return active;
    },
    get pending() {
      return queue.length;
    },
  };
}
