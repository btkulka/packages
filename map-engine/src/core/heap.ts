/**
 * A binary min-heap of string keys by cost, for the engine's Dijkstra searches. Ties pop in a fixed order for a
 * fixed sequence of pushes, which is what keeps a search deterministic.
 */
export class MinHeap {
  private a: Array<{ k: string; c: number }> = [];

  get size(): number {
    return this.a.length;
  }

  push(k: string, c: number): void {
    const a = this.a;
    a.push({ k, c });
    for (let i = a.length - 1; i > 0; ) {
      const p = (i - 1) >> 1;
      if (a[p]!.c <= a[i]!.c) break;
      [a[p], a[i]] = [a[i]!, a[p]!];
      i = p;
    }
  }

  /** The cheapest entry. Throws when empty. */
  pop(): { k: string; c: number } {
    const a = this.a;
    if (!a.length) throw new Error("MinHeap.pop on an empty heap");
    const top = a[0]!;
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      for (let i = 0; ; ) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l]!.c < a[m]!.c) m = l;
        if (r < a.length && a[r]!.c < a[m]!.c) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i]!, a[m]!];
        i = m;
      }
    }
    return top;
  }
}
