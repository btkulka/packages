// Dumps Starfall's prop placement for one seed as a map-engine fixture: the tiles around the region, the starter
// cottages and production sites, the sets propsForRegion derives from them (reserved ground, lanes, the villager's
// loop, the production footprints), and what src/v2/propPlacement.ts propsForRegion and villagePlacement.ts
// villageProps actually place. Run like dump-starfall.mts: `tsx dump-starfall-props.mts <seed> <out.json>`.
const [seedArg, outPath] = process.argv.slice(2);
const S = "file:///D:/source/starfall/src";
const ws = await import(`${S}/world/worldSeed.ts`);
ws.setWorldSeed(Number(seedArg));
const { genTile } = await import(`${S}/world/worldgen.ts`);
const { isRoad } = await import(`${S}/world/roads.ts`);
const { starterCottages, reservedTiles } = await import(`${S}/v2/settlement.ts`);
const { productionSites, productionReserved, productionFootprints, sizeOf, overhang } = await import(`${S}/v2/production.ts`);
const { starterPaths } = await import(`${S}/v2/pathNetwork.ts`);
const { villagerLoop } = await import(`${S}/v2/villagerRoute.ts`);
const { villageProps } = await import(`${S}/v2/villagePlacement.ts`);
const pp = await import(`${S}/v2/propPlacement.ts`);
const fs = await import("node:fs");

const RADIUS = 40;
/** Tiles dumped: the region plus the deepest neighbourhood any test reaches past its edge (wood within 3, a lip check beside). */
const PAD = 5;
const R = RADIUS + PAD;

// propsForRegion's own derivations (src/v2/propPlacement.ts), for the adapter.
const cottages = starterCottages();
const production = productionSites(cottages);
const reserved = reservedTiles(cottages).building;
for (const k of productionReserved(production).building) reserved.add(k);
const lanes = [...starterPaths(cottages, production).tiles.keys()];
for (const k of lanes) reserved.add(k);
const loop = villagerLoop(cottages);

const props = pp.propsForRegion(RADIUS);
const village = villageProps(cottages, genTile, productionFootprints(production), lanes).props;

// Tiles: one row string per y, 4 chars a tile, as in dump-starfall.mts: terrain letter, level (base 36), ramp
// letter or ".", road "r" or ".".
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

// Props: [kind index, x, y, tx, ty, yaw, scale, tilt, sink], in Starfall's order.
const kinds = Object.keys(pp.PROPS);
const enc = (p: any) => [kinds.indexOf(p.kind), p.x, p.y, p.tx, p.ty, p.yaw, p.scale, p.tilt, p.sink];

fs.writeFileSync(outPath, JSON.stringify({
  source: "starfall src/v2/propPlacement.ts propsForRegion(40) + villagePlacement.ts villageProps, seed " + seedArg,
  seed: Number(seedArg), radius: RADIUS, pad: PAD, rows,
  cottages: cottages.map((c: any) => [c.x, c.y, c.z, c.door]),
  sites: production.map((s: any) => [s.kind, s.x, s.y, s.z, s.front, sizeOf(s.kind), overhang(s.kind)]),
  siteFootprints: productionFootprints(production).map((f: any) => [f.x, f.y, f.w, f.h, f.door]),
  reserved: [...reserved].sort(),
  lanes: [...lanes].sort(),
  loop: (loop?.tiles ?? []).map((s: any) => `${s.x},${s.y}`),
  kinds,
  expect: { props: props.map(enc), village: village.map(enc) },
}));
console.log("seed", seedArg, "props", props.length, "village", village.length, JSON.stringify(pp.countProps(props)));
