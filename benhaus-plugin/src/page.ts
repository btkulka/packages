// A plug-in's page, made whole: its markup, style and script with chat-blocks' page.css, plugin.css and the runtime
// (window.BenhausPlugin) inlined, since a sandboxed page loads nothing from the app's folder.

import { PAGE_CSS } from "@btkulka/chat-blocks/page";
import { PLUGIN_CSS, PLUGIN_SCRIPT } from "./generated.js";

export { PLUGIN_CSS, PLUGIN_SCRIPT };

export interface PluginPageOptions {
  title?: string;
  /** More CSS, after the base. */
  style?: string;
  /** The page's markup. Default an empty #root. */
  body?: string;
  /** Its script, run after the runtime: `BenhausPlugin.connect().then((view) => …)`, or a bundle that imports connect itself. */
  script: string;
  /** Leave the runtime out (a bundle that imports it already has it). Default false. */
  bundled?: boolean;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
/** Text that goes inside <script> or <style>: nothing in it may close the element. */
const inline = (s: string, tag: "script" | "style") => s.replace(new RegExp(`</${tag}`, "gi"), `<\\/${tag}`);

export function pluginPage(o: PluginPageOptions): string {
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${esc(o.title ?? "Plug-in")}</title>`,
    `<style>${inline(PAGE_CSS, "style")}\n${inline(PLUGIN_CSS, "style")}${o.style ? `\n${inline(o.style, "style")}` : ""}</style>`,
    ...(o.bundled ? [] : [`<script>${inline(PLUGIN_SCRIPT, "script")}</script>`]),
    "</head>",
    "<body>",
    o.body ?? '<div id="root"></div>',
    `<script>${inline(o.script, "script")}</script>`,
    "</body>",
    "</html>",
  ].join("\n");
}
