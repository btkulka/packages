# @btkulka/contacts-plugin

The base for an app's plug-in in Benhäus's Contacts, on `@btkulka/benhaus-plugin`. An app that links its people to contacts keeps its own data on each one, and hands Contacts a view to draw it with in the contact's "In your apps". Edits made in that view come back to the app.

- **The data** is the app's own shape, kept per app on the contact (`contact.apps[app]`: `{ data, rev, at, by }`), synced between the owner's computers app by app. The app sends it whole (`benhaus.contacts.appData({ id, app, data, ifRev })`); a view's save lays a patch over it.
- **The view** is one page (`buildPlugin`), handed over with `contactsPluginRegistrar(client)({ app, title, html })`, which asks nothing of Benhäus while the page is unchanged.

## The view

```ts
import { connectContacts, daysAgo } from "@btkulka/contacts-plugin/runtime";

const ui = await connectContacts<MyData>({ name: "my-app-contacts" });
draw(ui.input);                 // { app, contact, data, rev, localId }
ui.onChange(draw);              // the contact or the data changed
await ui.save({ note: "hi" });  // laid over the app's data; the app reads it on its next pass
await ui.openApp(`/#/people/${ui.input.localId}`);
```

`ui.input.data` is null until the app has sent any. `daysAgo(day)` says a day as people do ("3 weeks ago").

## The app's sync pass

```ts
import { CONTACTS_SLOT, contactsPluginRegistrar, planAppData } from "@btkulka/contacts-plugin";

const plan = planAppData({ local, editable: ["note", "goalPerYear"], base, remote: { data, rev } });
// plan.pull: keys edited in Contacts to take into the app (this side's edit wins when both changed)
// plan.ifRev: the rev to send with the push, so it never writes over an edit it hasn't read
```

The base is the editable values as both sides last agreed them and the rev then; keep it with the link. Check pulled values as the app's own forms would, then send what the app keeps whenever it differs from what Contacts holds: a value that didn't pass is put right that way. Contacts refuses a push whose `ifRev` is behind (a view saved meanwhile); plan again on the next pass.

Habit Tracker is the worked example: `server/contacts-sync.ts` (the pass), `server/contacts-plugin.ts` (the build), `src/contacts-plugin/view.ts` (the view), `shared/contacts.ts`'s `PersonContactData` (the data).
