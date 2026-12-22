// What a Contacts plug-in works with: the contact its view is drawn for, and the data its app keeps on that contact.

/** Contacts' slot name for a plug-in drawn in a contact's "In your apps". */
export const CONTACTS_SLOT = "contacts";

/** A phone number or an email, with its label. */
export interface Labeled {
  value: string;
  label?: string;
}

/** Who the contact is: the fields every app shares. */
export interface ContactCard {
  id: string;
  name: string;
  aliases: string[];
  color: string;
  phones: Labeled[];
  emails: Labeled[];
  birthday?: string;
  archived?: boolean;
}

/** An app's data on a contact, as Contacts keeps it: the app's own shape, with a rev each save moves on. */
export interface AppDataState<D = Record<string, unknown>> {
  data: D;
  rev: number;
  /** When it was last saved, and on which computer. */
  at?: string;
  by?: string;
}

/** A Contacts plug-in's input: the contact, and its app's data there (null before the app has saved any). */
export interface ContactsPluginInput<D = Record<string, unknown>> {
  app: string;
  contact: ContactCard;
  data: D | null;
  rev: number;
  at?: string;
  /** The app's own id for this person, from its link. */
  localId?: string;
}

/** What Contacts answers a view's save with. */
export interface SaveResult {
  rev: number;
}
