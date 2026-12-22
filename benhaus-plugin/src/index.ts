// @btkulka/benhaus-plugin: views apps hand Benhäus to draw in its pages (Contacts' "In your apps" first), saved by
// Benhäus with the app's data. The protocol, the host's side (attachPlugin) and the page maker (pluginPage). The page's
// side is "@btkulka/benhaus-plugin/runtime" (connect); building one from source is "@btkulka/benhaus-plugin/build".

export { M, PLUGIN_EXT, pageHash, pluginId, type OpenParams, type PluginCapabilities, type PluginManifest, type SaveParams, APPS_PROTOCOL, isRpc, type HostContext, type JsonRpcId, type RpcMessage } from "./protocol.js";
export { attachPlugin, pluginFrameHtml, PLUGIN_SANDBOX, type AttachOptions, type PluginHost } from "./host.js";
/** The spec's style variables from a host's --ck-* ones (chat-blocks'), for a host's context. */
export { styleVariables } from "@btkulka/chat-blocks";
export { pluginPage, PLUGIN_CSS, PLUGIN_SCRIPT, type PluginPageOptions } from "./page.js";
export type { PluginView, ConnectOptions } from "./runtime.js";
