// Benhäus plug-ins: a view an app hands Benhäus to draw inside one of its pages (a "slot": Contacts' "In your apps"
// first), with the data the app keeps there. A plug-in is one self-contained HTML page, drawn in a sandboxed iframe
// (scripts only: no same origin, no network) that talks MCP Apps (SEP-1865) over postMessage, as an app's block in a
// claude-kit chat does (@btkulka/chat-blocks has the spec's names; this adds two methods). The host saves the page,
// so a plug-in shows with its app closed, on the phone remote and on Ben's other computers.
//
// The talk: the page asks ui/initialize, the host answers with its theme and what it can do, the page says
// initialized, and the host sends the slot's input as the tool input, again whenever it changes. Beyond the spec,
// under hostCapabilities.experimental["btkulka/plugin"]: save (the page's data, kept by the host for the app to
// read back) and open (the app itself, at a path of its own).
// Pure strings and types: the host (host.ts) and the page (runtime.ts) both use them.

import { APPS_PROTOCOL, M as APPS, isRpc, type HostContext, type InitializeResult, type JsonRpcId, type RpcMessage } from "@btkulka/chat-blocks";

export { APPS_PROTOCOL, isRpc, type HostContext, type InitializeResult, type JsonRpcId, type RpcMessage };

/** hostCapabilities.experimental's key for the plug-in methods. */
export const PLUGIN_EXT = "btkulka/plugin";

/** The JSON-RPC methods a plug-in and its host use: the spec's, and two more. */
export const M = {
  ...APPS,
  /** Beyond the spec: the page's data for the host to keep. Params SaveParams; result whatever the host answers (SaveResult for Contacts). */
  save: `${PLUGIN_EXT}/save`,
  /** Beyond the spec: open the plug-in's app, at a path of its own. Params OpenParams; result {}. */
  open: `${PLUGIN_EXT}/open`,
} as const;

export interface SaveParams {
  /** What to keep. A host may take it whole or as a patch over what it has (Contacts: a patch, shallow). */
  data: unknown;
}

export interface OpenParams {
  /** A path in the app ("/#/people/12"); left out, the app's start. */
  path?: string;
}

/** What hostCapabilities.experimental["btkulka/plugin"] says the host can do for a page. */
export interface PluginCapabilities {
  save?: boolean;
  open?: boolean;
}

/** A plug-in as an app hands it over, and as the host keeps it. */
export interface PluginManifest {
  /** The app's tool id in Benhäus (habit-tracker). */
  app: string;
  /** Where it's drawn: "contacts" for a contact's "In your apps". */
  slot: string;
  /** Its name over the view ("Habit Tracker"). */
  title: string;
  /** The page, whole (pluginPage or buildPlugin make it). */
  html: string;
  /** The app's own version string for it, if it keeps one. */
  version?: string;
}

/** A plug-in's id: its app and slot. */
export const pluginId = (app: string, slot: string): string => `${app}/${slot}`;

/** A short, stable hash of a page, so a host or app can tell an unchanged one (FNV-1a, 32 bits, hex). */
export function pageHash(html: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < html.length; i++) {
    h ^= html.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}
