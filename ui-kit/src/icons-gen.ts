// The icon-subset generator's decisions (the `ui-kit-icons` bin reads files and writes the result): an icon's
// inner SVG out of an Iconify JSON set (Lucide, Tabler…) or the app's own drawings, cleaned so the page's stroke
// settings apply, and the src/icons.gen.ts module made from the app's lists. No node:* imports.

/** An Iconify JSON set as @iconify-json/<set>/icons.json has it. */
export interface IconifySet {
  prefix?: string;
  width?: number;
  height?: number;
  icons: Record<string, { body: string; width?: number; height?: number }>;
  aliases?: Record<string, { parent: string }>;
}

/** A tile or picker icon: [name, source, label, group, keywords], or the same as an object. */
export type IconEntry = readonly [name: string, source: string, label: string, group: string, keywords?: readonly string[]] | { name: string; icon: string; label: string; group: string; keywords?: readonly string[] };

export interface IconsConfig {
  /** Where the module goes, from the config's folder. Default "src/icons.gen.ts". */
  out?: string;
  /** The set a source without a prefix comes from. Default "lucide". */
  defaultSet?: string;
  /** Drawings of the app's own on the same grid ("custom:tomato"): inner SVG markup. */
  custom?: Record<string, string>;
  /** Every icon must be this many px square. Default 24. */
  size?: number;
  /** IconDef[] exports, by export name: `{ FOOD_ICONS: [["carrot", "lucide:carrot", "Carrot", "Vegetables", ["carrot"]]] }`. */
  lists?: Record<string, readonly IconEntry[]>;
  /** name → inner SVG exports, by export name: `{ UI_ICONS: { undo: "lucide:undo-2", plus: "plus" } }`, or a list of names. */
  maps?: Record<string, Record<string, string> | readonly string[]>;
  /** Maps keep their keys as a type (`as const` and a `<Export>Name` type). Default true. */
  typedMaps?: boolean;
  /** Where IconDef is imported from. Default "@btkulka/ui-kit". */
  typesFrom?: string;
  /** A line about what the icons are for, in the header. */
  about?: string;
}

const LICENSES: Record<string, string> = { lucide: "Lucide (ISC)", tabler: "Tabler Icons (MIT)", mdi: "Material Design Icons (Apache 2.0)", ph: "Phosphor (MIT)", heroicons: "Heroicons (MIT)" };

/** "lucide:undo-2" → ["lucide", "undo-2"]; "undo-2" → [defaultSet, "undo-2"]. */
export function splitSource(src: string, defaultSet = "lucide"): [string, string] {
  const i = src.indexOf(":");
  return i < 0 ? [defaultSet, src] : [src.slice(0, i), src.slice(i + 1)];
}

/** The sets a config uses (custom aside), so the bin loads only those. */
export function setsUsed(config: IconsConfig): string[] {
  const def = config.defaultSet ?? "lucide";
  const out = new Set<string>();
  for (const list of Object.values(config.lists ?? {})) for (const e of list) out.add(splitSource(Array.isArray(e) ? (e as readonly string[])[1] : (e as { icon: string }).icon, def)[0]);
  for (const map of Object.values(config.maps ?? {})) for (const src of Array.isArray(map) ? map : Object.values(map)) out.add(splitSource(src as string, def)[0]);
  out.delete("custom");
  return [...out].sort();
}

/** One icon's inner SVG with its own stroke settings, wrapping groups and blank backgrounds taken off. */
export function iconBody(src: string, sets: Record<string, IconifySet>, o: { custom?: Record<string, string>; size?: number; defaultSet?: string } = {}): string {
  const [set, name] = splitSource(src, o.defaultSet);
  if (set === "custom") {
    const c = o.custom?.[name];
    if (!c) throw new Error(`No custom icon "${name}"`);
    return c.trim();
  }
  const json = sets[set];
  if (!json) throw new Error(`The icon set "${set}" isn't loaded (install @iconify-json/${set} in the app)`);
  let icon = json.icons[name];
  if (!icon && json.aliases?.[name]) icon = json.icons[json.aliases[name].parent];
  if (!icon) throw new Error(`${set} has no icon "${name}"`);
  const size = o.size ?? 24;
  const w = icon.width ?? json.width ?? 16;
  const h = icon.height ?? json.height ?? w;
  if (w !== size || h !== size) throw new Error(`${set}:${name} is ${w}×${h}px, not ${size}`);
  return icon.body
    .replace(/<g[^>]*>/g, "")
    .replace(/<\/g>/g, "")
    .replace(/<path[^>]*d="M0 0h24v24H0z"[^>]*\/>/g, "")
    .replace(/\s(?:stroke|stroke-width|stroke-linecap|stroke-linejoin)="[^"]*"/g, "")
    .replace(/\sfill="none"/g, "")
    .trim();
}

const entryOf = (e: IconEntry) => (Array.isArray(e) ? { name: e[0], icon: e[1], label: e[2], group: e[3], keywords: e[4] ?? [] } : { ...(e as Exclude<IconEntry, readonly unknown[]>), keywords: (e as { keywords?: readonly string[] }).keywords ?? [] });

/** The module's text and what's in it. Throws on a missing icon, a wrong size or two icons of one name in a list. */
export function buildIconsModule(config: IconsConfig, sets: Record<string, IconifySet>, scriptName = "ui-kit-icons"): { text: string; counts: Record<string, number> } {
  const opts = { custom: config.custom, size: config.size, defaultSet: config.defaultSet };
  const counts: Record<string, number> = {};
  const parts: string[] = [];
  const lists = Object.entries(config.lists ?? {});
  for (const [exportName, list] of lists) {
    const seen = new Set<string>();
    const defs = list.map((raw) => {
      const e = entryOf(raw);
      if (seen.has(e.name)) throw new Error(`Two icons named "${e.name}" in ${exportName}`);
      seen.add(e.name);
      return { name: e.name, label: e.label, group: e.group, keywords: [...e.keywords], body: iconBody(e.icon, sets, opts) };
    });
    counts[exportName] = defs.length;
    parts.push(`export const ${exportName}: IconDef[] = [\n${defs.map((d) => `  ${JSON.stringify(d)}`).join(",\n")},\n];`);
  }
  const typed = config.typedMaps ?? true;
  for (const [exportName, map] of Object.entries(config.maps ?? {})) {
    const pairs: [string, string][] = Array.isArray(map) ? (map as readonly string[]).map((n) => [splitSource(n, config.defaultSet)[1], n]) : Object.entries(map as Record<string, string>);
    const seen = new Set<string>();
    const lines = pairs.map(([k, src]) => {
      if (seen.has(k)) throw new Error(`Two icons named "${k}" in ${exportName}`);
      seen.add(k);
      return `  ${JSON.stringify(k)}: ${JSON.stringify(iconBody(src, sets, opts))}`;
    });
    counts[exportName] = lines.length;
    const typeName = `${exportName.replace(/_?ICONS$/i, "").toLowerCase().replace(/(^|_)(\w)/g, (_, __, c: string) => c.toUpperCase()) || "Icon"}IconName`;
    parts.push(
      typed
        ? `export const ${exportName} = {\n${lines.join(",\n")},\n} as const satisfies Record<string, string>;\n\nexport type ${typeName} = keyof typeof ${exportName};`
        : `export const ${exportName}: Record<string, string> = {\n${lines.join(",\n")},\n};`,
    );
  }
  const used = setsUsed(config);
  const credit = [...used.map((s) => LICENSES[s] ?? s), ...(config.custom && Object.keys(config.custom).length ? ["a few drawn for this app"] : [])].join(", ") || "nothing yet";
  const header = [`// Made by ${scriptName} from ${credit}.${config.about ? ` ${config.about}` : ""}`, `// Don't edit by hand: change the lists in the icons config and run the generator again.`, ""];
  const imports = lists.length ? [`import type { IconDef } from ${JSON.stringify(config.typesFrom ?? "@btkulka/ui-kit")};`, ""] : [];
  return { text: [...header, ...imports, parts.join("\n\n"), ""].join("\n"), counts };
}
