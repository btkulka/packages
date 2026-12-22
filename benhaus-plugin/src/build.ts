// Building a plug-in from source (Node only): its entry bundled by esbuild into one script (importing
// "@btkulka/benhaus-plugin/runtime" and anything else it needs), and its CSS, made into one page with pluginPage.
// esbuild is the app's own (Vite brings it); it's loaded only when this runs.

import { readFileSync } from "node:fs";
import { pluginPage } from "./page.js";

export interface BuildPluginOptions {
  /** The entry, a .ts or .js file. */
  entry: string;
  /** CSS files to inline after the base. */
  css?: string[];
  title?: string;
  body?: string;
  /** Minify the script. Default true. */
  minify?: boolean;
}

export async function buildPlugin(o: BuildPluginOptions): Promise<string> {
  const { build } = (await import("esbuild")) as typeof import("esbuild");
  const out = await build({
    entryPoints: [o.entry],
    bundle: true,
    format: "iife",
    platform: "browser",
    target: ["chrome110", "firefox115", "safari16"],
    minify: o.minify ?? true,
    legalComments: "none",
    write: false,
    logLevel: "warning",
  });
  return pluginPage({
    title: o.title,
    body: o.body,
    style: (o.css ?? []).map((f) => readFileSync(f, "utf8")).join("\n"),
    script: out.outputFiles[0].text.trim(),
    bundled: true,
  });
}
