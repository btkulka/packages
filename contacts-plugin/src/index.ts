// @btkulka/contacts-plugin: the base for an app's plug-in in Benhäus's Contacts (on @btkulka/benhaus-plugin). An app
// keeps its own data on each contact it links and hands Contacts a view to draw it with, in the contact's
// "In your apps"; edits made in the view come back to the app. The page's side is "@btkulka/contacts-plugin/runtime"
// (connectContacts); the app's side is here: the types, planAppData for its sync pass, and registering the plug-in.

import type { BenhausClient } from "@btkulka/benhaus-client";
import { pageHash } from "@btkulka/benhaus-plugin";
import { CONTACTS_SLOT } from "./types.js";

export { CONTACTS_SLOT, type AppDataState, type ContactCard, type ContactsPluginInput, type Labeled, type SaveResult } from "./types.js";
export { planAppData, type AppDataBase, type AppDataPlan } from "./sync.js";

export interface ContactsPluginOptions {
  /** The app's tool id in Benhäus. */
  app: string;
  /** Its name over the view. */
  title: string;
  /** The page, whole (benhaus-plugin's buildPlugin or pluginPage). */
  html: string;
}

/**
 * Hands Contacts the app's plug-in, once per page: a later call with the same page asks nothing of Benhäus.
 * Returns whether it was sent.
 */
export function contactsPluginRegistrar(client: Pick<BenhausClient, "contacts">) {
  let sent: string | undefined;
  return async (o: ContactsPluginOptions): Promise<boolean> => {
    const hash = `${o.app}:${o.title}:${pageHash(o.html)}`;
    if (hash === sent) return false;
    await client.contacts.plugin({ app: o.app, slot: CONTACTS_SLOT, title: o.title, html: o.html });
    sent = hash;
    return true;
  };
}
