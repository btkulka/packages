/**
 * What a path network adds for walkers (Starfall's villagerRoute, Tome's tokens): the extra steps stairs and
 * bridges allow, and the decks to stand on over water.
 */
import { tileKey, type Step } from "../core/index.js";
import type { PathNetwork } from "./network.js";

export interface Walkways {
  /** "ax,ay>bx,by" for every extra step (up/down a flight of stairs; along a bridge, bank to deck to bank), both ways. */
  links: Set<string>;
  /** Water tiles a bridge deck covers (standable). */
  decks: Set<string>;
  /** Deck height (levels, fractional) over each bridge tile. */
  deckZ: Map<string, number>;
  /** Tiles a flight of stairs stands on (a foot lands half a level up, like a ramp). */
  stairTiles: Set<string>;
  /** Every lane tile (walkers prefer them). */
  lanes: Set<string>;
}

export function walkwaysOf(net: PathNetwork): Walkways {
  const links = new Set<string>();
  const link = (a: Step, b: Step) => {
    links.add(`${a.x},${a.y}>${b.x},${b.y}`);
    links.add(`${b.x},${b.y}>${a.x},${a.y}`);
  };
  const stairTiles = new Set<string>();
  for (const s of net.stairs) {
    link({ x: s.x, y: s.y }, { x: s.toX, y: s.toY });
    stairTiles.add(tileKey(s.x, s.y));
  }
  const decks = new Set<string>();
  const deckZ = new Map<string, number>();
  for (const b of net.bridges) {
    const chain = [b.from, ...b.water, b.to];
    for (let i = 0; i + 1 < chain.length; i++) link(chain[i]!, chain[i + 1]!);
    const n = b.water.length + 1;
    b.water.forEach((w, i) => {
      decks.add(tileKey(w.x, w.y));
      deckZ.set(tileKey(w.x, w.y), b.zFrom + ((b.zTo - b.zFrom) * (i + 1)) / n);
    });
  }
  return { links, decks, deckZ, stairTiles, lanes: new Set(net.tiles.keys()) };
}
