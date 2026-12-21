// @btkulka/macos-contacts: macOS Contacts, read-only. Node only; the app hands in the SQLite driver.

export { FULL_DISK_ACCESS_URL, accessHint, isPermissionError, responsibleApp } from "./access.js";
export { handleKey } from "./handle.js";
export {
  contactsDatabases,
  readContacts,
  type Contact,
  type ContactEmail,
  type ContactPhone,
  type ContactSource,
  type ContactsResult,
  type ReadContactsOptions,
} from "./read.js";
export { contactIndex, type ContactIndex } from "./people.js";
