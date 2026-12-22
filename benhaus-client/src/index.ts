// @btkulka/benhaus-client: call Benhäus (Ben's desktop hub) from any local app, and share its Google sign-ins.

export { createBenhausClient, type BenhausClient, type BenhausClientOptions, type CallOptions, type ToolCallResult } from "./client.js";
export { readDiscovery, defaultDiscoveryFile, credentialsTokenFile, type BenhausDiscovery } from "./discovery.js";
export { BenhausError, isBenhausError, type BenhausErrorKind } from "./errors.js";
export { createProfileCache, PERSON_HEADER, REMOTE_COOKIE, requestPerson, type RequestLike, type RequestPerson } from "./people.js";
export { loadCredential, applyBenhausEnv, type LoadCredentialOptions, type LoadedCredential, type ApplyEnvOptions, type ApplyEnvResult } from "./credentials.js";
export type {
  AddContactInput,
  Contact,
  ContactAppData,
  ContactChanges,
  ContactField,
  ContactFields,
  ContactLabeled,
  ContactLink,
  ContactMatch,
  ContactMatchInput,
  ContactsList,
  ContactsListInput,
  PluginInput,
  BenhausHealth,
  BenhausProfile,
  BenhausVertical,
  CalendarEvent,
  CalendarEventsInput,
  CalendarEventsResult,
  CreateEventInput,
  DeleteEventInput,
  DeleteEventResult,
  UpdateEventInput,
  CredentialEnvResult,
  CredentialRead,
  CredentialDeleteResult,
  CredentialSummary,
  CredentialsList,
  CredentialValues,
  GoogleAccountEntry,
  GoogleAccountsResult,
  GoogleCalendarEntry,
  MailAction,
  MailMessage,
  MailSearchResult,
  MailThreadDetail,
  MailThreadSummary,
  ModifyMailResult,
  NotifyInput,
  SendMailInput,
  SendMailResult,
  SetCredentialInput,
} from "./types.js";


// The selected agent is read when a new AI operation starts, so changes in Benhäus take effect without restarting apps.
import { createBenhausClient as createClient } from "./client.js";
export async function selectedBenhausAi(env: NodeJS.ProcessEnv = process.env): Promise<{ agent: string; model?: string; approvalPolicy?: "on-request" | "untrusted" | "never" | "auto-review"; effort?: "" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" } | undefined> {
  if (env.BENHAUS_MANAGED_AI !== "1") return undefined;
  const result = await createClient({ timeoutMs: 3000 }).call<{ chat: { agent?: string; pickedModel?: string; model?: string; approvalPolicy?: "on-request" | "untrusted" | "never" | "auto-review"; effort?: "" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" } }>("get_claude_chat", { limit: 0 });
  if (!result?.chat) throw new Error("Select an AI in Benhäus first.");
  return { agent: result.chat.agent ?? "claude", model: result.chat.pickedModel || result.chat.model || undefined, approvalPolicy: result.chat.approvalPolicy, effort: result.chat.effort };
}
