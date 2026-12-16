// Dumps Starfall's starter path network for one seed as a map-engine fixture: the tiles, the blocked and flank
// sets, roots and ends exactly as src/v2/pathNetwork.ts derives them, and what it lays.
const [seedArg, outPath] = process.argv.slice(2);
const S = "file:///D:/source/starfall/src";
const ws = await import(`${S}/world/worldSeed.ts`);
ws.setWorldSeed(Number(seedArg));
const { genTile } = await import(`${S}/world/worldgen.ts`);
const { isRoad } = await import(`${S}/world/roads.ts`);
const { starterCottages, yardOf } = await import(`${S}/v2/settlement.ts`);
const { productionSites, sizeOf } = await import(`${S}/v2/production.ts`);
const pn = await import(`${S}/v2/pathNetwork.ts`);
const fs = await import("node:fs");

const R = pn.STARTER_PATH_RADIUS;
const key = (x: number, y: number) => `${x},${y}`;
const cottages = starterCottages();
const sites = productionSites(cottages);
const outings = pn.outingsOf(cottages, sites);
const net = pn.pathNetwork(cottages, sites, R, genTile, [], outings);

// Tiles: one row string per y, 4 chars a tile: terrain letter, level (base 36), ramp letter or ".", road "r" or ".".
const T: Record<string, string> = { grass: "g", forest: "f", dirt: "d", sand: "s", stone: "t", water: "w" };
const rows: string[] = [];
for (let y = -R; y <= R; y++) {
  let row = "";
  for (let x = -R; x <= R; x++) {
    const t = genTile(x, y);
    if (!(t.terrain in T)) throw new Error("terrain " + t.terrain);
    const ramp = t.ramp ? { se: "a", sw: "b", nw: "c", ne: "d" }[t.ramp as string] : ".";
    row += T[t.terrain] + t.z.toString(36) + ramp + (isRoad(x, y) ? "r" : ".");
  }
  rows.push(row);
}

// Blocked + flank, as pathNetwork builds them.
const blocked = new Set<string>();
const IDOL_R = 1, GLADE_RING = 2;
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
for (const c of cottages) for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) blocked.add(key(c.x + dx, c.y + dy));
for (const s of sites) { const n = sizeOf(s.kind); for (let oy = 0; oy < n; oy++) for (let ox = 0; ox < n; ox++) blocked.add(key(s.x + ox, s.y + oy)); }
for (let x = -IDOL_R; x <= IDOL_R; x++) for (let y = -IDOL_R; y <= IDOL_R; y++) blocked.add(key(x, y));
const roots: number[][] = [];
for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) {
  if (blocked.has(key(x, y)) || genTile(x, y).terrain === "water") continue;
  if (Math.max(Math.abs(x), Math.abs(y)) === GLADE_RING) roots.push([x, y]);
}
const flank = new Set<string>();
const ways = new Set<string>();
for (const c of cottages) {
  const yard = yardOf(c);
  const [ox, oy] = c.door === "+x" ? [1, 0] : c.door === "-x" ? [-1, 0] : c.door === "+y" ? [0, 1] : [0, -1];
  const open = [...yard, ...yard.map(([ax, ay]: number[]) => [ax + ox, ay + oy])];
  for (let y = c.y - 2; y <= c.y + 3; y++) for (let x = c.x - 2; x <= c.x + 3; x++) {
    if (open.some(([ax, ay]: number[]) => ax === x && ay === y) || isRoad(x, y) || genTile(x, y).terrain === "dirt") continue;
    blocked.add(key(x, y));
  }
  for (const [ax, ay] of open) ways.add(key(ax, ay));
  for (const [yx, yy] of yard) for (const [dx, dy] of DIRS) {
    const fx = yx + dx, fy = yy + dy;
    if (!yard.some(([ax, ay]: number[]) => ax === fx && ay === fy)) flank.add(key(fx, fy));
  }
}
const solid = new Set<string>();
for (const c of cottages) for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) solid.add(key(c.x + dx, c.y + dy));
for (const s of sites) { const n = sizeOf(s.kind); for (let oy = 0; oy < n; oy++) for (let ox = 0; ox < n; ox++) solid.add(key(s.x + ox, s.y + oy)); }
for (const k of ways) { const [x, y] = k.split(",").map(Number); if (!solid.has(k) && Math.max(Math.abs(x), Math.abs(y)) > IDOL_R) blocked.delete(k); }

const ends = [...cottages.map((c: any) => { const [a] = yardOf(c); return { x: a[0], y: a[1] }; }), ...sites.map((s: any) => pn.frontTile(s))];
ends.sort((a: any, b: any) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y) || a.x - b.x || a.y - b.y);

fs.writeFileSync(outPath, JSON.stringify({
  source: "starfall src/v2/pathNetwork.ts starterPaths, seed " + seedArg,
  seed: Number(seedArg), radius: R, rows,
  blocked: [...blocked].sort(), flank: [...flank].sort(), roots,
  ends: ends.map((e: any) => [e.x, e.y]), outings: outings.map((e: any) => [e.x, e.y]),
  expect: {
    tiles: [...net.tiles.values()].map((t: any) => [t.x, t.y, t.kind]),
    segments: net.segments.map(([a, b]: any) => [a.x, a.y, b.x, b.y]),
    stairs: net.stairs, bridges: net.bridges, ends: net.ends.map((e: any) => [e.x, e.y]),
  },
}));
console.log("seed", seedArg, "tiles", net.tiles.size, "stairs", net.stairs.length, "bridges", net.bridges.length, "ends", net.ends.length);
