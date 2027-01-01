# @epicenter/browser

Write locally without an account. Connecting to a space and syncing a
document are separate actions.

## Run the notebook

With a recent Bun, run the [starter](starter/) included in the package:

```sh
mkdir my-notebook && cd my-notebook
bun add @epicenter/browser
cp node_modules/@epicenter/browser/starter/{index.html,notebook.ts,serve.ts} .
bun run serve.ts
```

Open the printed URL. Bun bundles [notebook.ts](starter/notebook.ts) for the
browser. Each note has a typed creation date and an editable text body.
Its first line appears in the note picker.

**Smoke test:** Choose **New note**, type two lines, and wait for **Saved in
this browser**. Add another note, switch between them, then reload after
saving. Both should remain. With the page open, stop the server and keep
editing. Restart it at the same origin before reloading. The editor works
offline; the page itself isn't cached for offline launch.

**Optional Cloud:** Use an issuer you trust. A signed-in administrator on
that issuer must register the app at `/apps/new` with the exact callback
`https://<app-host>/callback`. Registration isn't self-service. Serve the
starter through HTTPS on a different origin from the issuer, forwarding
both routes to [serve.ts](starter/serve.ts). Set `registration.server` to
the issuer origin and `registration.clientId` to the supplied public ID in
`notebook.ts`, then restart Bun. HTTP localhost is for local editing only.
The HTTPS origin has its own browser storage.

In a disposable space, **Connect** should show the space name without
transferring notes. **Sync now** exchanges the whole notebook once. Later
edits stay local until you click again. Disconnecting doesn't erase notes
or undo the first sync's destination binding.

## Choose storage

Import top-level functions from `@epicenter/browser`. The examples use
`import * as browser` to distinguish `browser.document` from the DOM.
For account access, `@epicenter/browser/cloud` exports `connect` and the
types `Space` and `Model`. If serving the standalone ES module by URL
instead, import `dist/epicenter.js` as a namespace and use its
`cloud.connect` alongside its document functions.

This generation uses fresh IndexedDB databases named `epicenter:documents:<name>`
and worker SQLite directories named `epicenter-sqlite-<name>`. It never imports
or deletes prior layouts.

| When the app needs… | Open | Value |
| --- | --- | --- |
| Collaborative rows | `await browser.document(name).open()` | Named collections of fields and text |
| Binary attachments | `browser.blobs(name)` | Native Blob values in IndexedDB |
| Independent online records | `space.records(name, fields)` | Typed Markdown |
| Many local rows, indexes or SQL | `await sqlite(name)` in the [existing worker entry](#query-a-local-sqlite-file) | SQL rows |

## Collections

Start with a document for the data you open and sync together. A collection
holds rows keyed by stable string IDs. Each row has JSON fields and one
collaborative plain-text body. Browser and Bun share the same API.

### Typed collections

Declare the fields this reader understands. Two readers can open the same
document with different declarations. Neither declaration changes what sync
stores or sends.

```ts
import * as browser from '@epicenter/browser'
import { field } from '@epicenter/browser'
import { partitionResults, unwrap } from 'wellcrafted/result'

const notebook = browser.document('notebook', {
  notes: { edited: field.datetime(), pinned: field.boolean() },
})
await using doc = unwrap(await notebook.open())
const id = crypto.randomUUID()
unwrap(doc.collections.notes.create(id, {
  edited: new Date().toISOString(), pinned: false,
}))
unwrap(doc.collections.notes.text(id).insert(0, 'First line'))
const stop = doc.collections.notes.subscribe(id, () => {
  console.log(doc.collections.notes.get(id))
})
unwrap(doc.collections.notes.patch(id, { pinned: true }))
stop()
const { oks, errs } = partitionResults(doc.collections.notes.entries())
unwrap(await doc.whenSaved())
```

- `get(id)` returns a detached `Ok({ key, fields, body })`, `Ok(null)` for a
  missing row or `Err(InvalidRecord)` for an incompatible row. Each entry
  has its own Result: read `oks[i].data` or inspect `errs[i].error.key`.
- `create` requires an unused local ID. `patch` requires an existing row.
  Both validate the resulting fields before writing. Patch only declared
  fields; other metadata survives. Use `delete(id)` to remove the whole row.
- `subscribe(notify)` watches this collection. `subscribe(id, notify)` follows a
  key even before creation and across deletion and reuse. Both signal when
  to read again and stop on close. Unlike subscriptions, `text(id)` binds to
  one existing row and expires when it is removed or replaced.

### Collections without a schema

Use `doc.collection(name)` to work with raw rows, including those that don't
match a declaration. Its reads are direct and `set` replaces **all** fields.

```ts
import * as browser from '@epicenter/browser'
import { materialize } from '@epicenter/browser'
import { unwrap } from 'wellcrafted/result'

const floorPlan = browser.document('floor-plan')
await using board = unwrap(await floorPlan.open())
const shapes = board.collection('shapes')
const id = crypto.randomUUID()
unwrap(shapes.set(id, { x: 10, y: 12, width: 40, height: 20, fill: 'red' }))
unwrap(shapes.text(id).insert(0, 'Entrance'))
unwrap(shapes.patch(id, { x: 30 }))
unwrap(await board.whenSaved())
const file = unwrap(materialize(board)).get(`floor-plan/shapes/${id}.md`)
```

| Operation | Contract |
| --- | --- |
| `get(id)` | Detached `{ fields, body }`, or `undefined` |
| `entries()` | Detached ID and row pairs, with no guaranteed order |
| `set(id, fields)` | Create a row or replace all its fields, keeping existing text |
| `patch(id, fields)` | Change only supplied fields on an existing row |
| `delete(id)` | Remove the row if present |
| `text(id)` | Bind to an existing row's body with `read()`, `insert(offset, text)` and `replace(expected, next)` |

Use `patch` for edits to individual fields. Different fields merge independently.
A nested JSON value changes as a unit. Assign a unique ID at creation. Two
offline creations with the same ID compete for one row. Use UTF-16 offsets for
insertion. A text binding expires on row deletion or replacement. Missing rows
throw on binding. Mutations return Results. Use `board.subscribe(redraw)` for
all changes and `board.signal` to cancel UI listeners on close. Keep each root
dedicated to one model. The [drawing app](checks/drawing.ts) uses only collections.

`materialize` writes fields into front matter and the caption into the file
body for ordinary field names. See the export rules below for JSON fallbacks.

### Plain text editors

Name a document for its role. Use the session for edits and the named
document for sync, even after a session closes.

```ts
const notebook = browser.document('notebook')
await using session = unwrap(await notebook.open())
const notes = session.collection('notes')
if (!notes.get('draft')) unwrap(notes.set('draft', { title: 'Draft' }))
const body = notes.text('draft')
const before = body.read()
unwrap(body.replace(before, [{ from: 0, to: 0, insert: 'Hello ' }]))
```

Use `replace(before, after)` for one contiguous edit. For multiple cursors,
pass an array of ordered, non-overlapping ranges in the original string.
Offsets count UTF-16 code units and `to` is exclusive. An empty insert
deletes a range. All changes form one transaction. A stale base or invalid
range rejects the entire batch. Keep the user's draft on failure.

The [CodeMirror 6 example](checks/codemirror.ts) submits individual ranges,
marks incoming changes as remote, and detaches when the session closes.
It compares full strings for incoming updates and assumes LF line endings.
CodeMirror is a test dependency only. See the [notebook](checks/notebook.ts)
for a local two-replica example.

## Handling results

Fallible operations return Wellcrafted `{ data, error }` results. Check
`error` before using `data`, including after writes. A successful delete
can return `false`, and a successful online read can return `null`.
Untyped local lookups, subscriptions and Markdown conversion stay direct.

```ts
import * as browser from '@epicenter/browser'
import { field } from '@epicenter/browser'

const board = browser.document('tasks', { items: { done: field.boolean() } })

async function finish(key: string) {
  const { data: handle, error: openError } = await board.open()
  if (openError?.name === 'DocumentBusy') return 'Close the other tab and retry.'
  if (openError) throw Error(openError.message)
  await using tasks = handle
  const { error } = tasks.collections.items.patch(key, { done: true })
  if (error) throw Error(error.message)
}
```

The examples stop on unexpected errors at the outermost boundary. In an app, propagate
the result or handle specific names like `StorageFailed` and `ExportFailed`.

## Blobs

```ts
import { blobs } from '@epicenter/browser'
import { unwrap } from 'wellcrafted/result'

const images = blobs('images')
const id = crypto.randomUUID()
unwrap(await images.put(id, new Blob(['hello'], { type: 'text/plain' })))
const image = unwrap(await images.get(id)) // Blob or null
const ids = unwrap(await images.keys()) // IDs only; no file payloads
const removed = unwrap(await images.delete(id)) // false if missing
```

A put replaces the value at that ID. Keep filenames and relationships in the
app. A File comes back as a Blob with bytes and media type, not a filename.
Local puts resolve after IndexedDB commits. The browser can still evict site
data. A document and its blobs do not share a transaction or a sync protocol.

With a blob-enabled issuer and fresh space consent, use
`space.blobs('images')` for the same explicit operations. Never blindly retry an unconfirmed remote change. A document
sync sends only the IDs you put in the document, not the referenced bytes.

## References and handles

`browser.document(name)` returns a synchronous, immutable `DocumentReference`.
It does no I/O. Pass it directly to `sync` or `pull` before, during or after
editing. The SDK borrows the live store or temporarily loads it for validation
and exchange. A reference does not retain the store. A failed open returns an
error before contacting the peer.

`await reference.open()` returns a Result containing a `DocumentHandle`.
Use `await using` for a script. Scope exit waits for local writes and throws
on failure. For a long-lived UI, check `const { error } = await handle.close()`
when releasing the handle. Both paths revoke access immediately and share one
cleanup promise. Browser shutdown may interrupt asynchronous work.
Another tab holding this name returns `DocumentBusy` on open or exchange.
Close that tab and retry. Browser ownership requires Web Locks.
After `StorageFailed`, pause editing and keep the handle open. Check
`const { error } = await handle.retrySave()` to save the current in-memory
snapshot. A retry refuses to overwrite a newer IndexedDB entry. If recovery
fails, copy the unsaved text before closing all handles and reopening the
last committed state. Waiting, syncing and closing never request a retry.
An unexpected close reports `DocumentClosed`.
Check the synchronous Result of `set` and `delete` for rejected edits. Saving starts
automatically. Check `await handle.whenSaved()` before promising a local
save or releasing a handle when confirmation matters. It waits through edits
made before the call. Later edits may still be saving. Read `saveState` and
subscribe using `onSaveStateChange` for `saved`, `saving` and `failed` (with
`error`). Only a successful exchange confirms a peer received changes.

## Connect, then choose when to sync

Have a signed-in issuer administrator [register the app](#run-the-notebook).
Serve a quiet same-origin page at `/callback`. Keep the query
string intact and allow the opener to read the URL. Start each authorization
from a user gesture so the popup can open.

```ts
import * as browser from '@epicenter/browser'
import { connect } from '@epicenter/browser/cloud'
import { keepSynced, pull, sync } from '@epicenter/browser'
import { unwrap } from 'wellcrafted/result'

const registration = { clientId: 'your-registered-id', server: 'https://issuer.example' }
const tasks = browser.document('tasks')

// In the Connect button handler
const { space } = unwrap(await connect({ ...registration, space: true }))
console.log(space.name, space.spaceId)

// Later, in separate handlers
const syncNow = () => sync(tasks, space)
const receiveOnly = () => pull(tasks, space)
```

A space is a coarse permission boundary. The application may read, change
and delete information there, including information created by other apps.
Connection alone exchanges no documents. The browser holds the OAuth access
token in memory for at most one hour. There is no persistent refresh.
`space.disconnect()` ends this handle locally. `space.reconnect()` requests
interactive approval again for the same identity. Retry operations explicitly.

`sync` receives changes then sends the local difference once. `pull` merges
incoming changes without uploading edits. Both send a state vector. The first
exchange binds the replica durably to its destination before sending that
vector. A failed network request still leaves the binding in place. A
different destination returns `DestinationMismatch`. Direct local peers and
custom exchange functions use a separate unmanaged binding. A copy used
with either cannot later sync with a space, or vice versa.

Use `subscribe` to redraw a view without sending anything. Use `keepSynced` only
when the user wants two-way sync for as long as the editor is open. Starting
it on a visible page can upload edits made before you connected. It sends
new edits as they happen and checks a space for remote changes every 30
seconds while visible. For a Sync button, use `sync` instead.

```ts
const editor = unwrap(await tasks.open())
const stop = keepSynced(editor, space, ({ error }) => {
  if (error) console.error(error.message)
})

// When leaving the editor
stop()
unwrap(await editor.close())
```

`stop()` cancels requests and ignores late replies without closing the editor.
Closing the editor or disconnecting the space also stops continuous sync.

All three operations accept a custom exchange function or `{ sync, watch? }`
instead of a space. Only `keepSynced` opens the optional watch stream. If it ends,
polling resumes. For another local document, use `pull` or `sync`.

Use 1–63 lowercase ASCII letters, digits and hyphens starting with a letter
for document names. Pages sharing a site origin and browser profile share
a local copy even after disconnect. Use separate browser profiles to isolate
local access. `browser.removeDocument(name)` erases that device copy, including
unsent edits. Never erase a copy automatically when a connection changes.

Check `result.error` on every exchange. Handle `NeedsConnection`, `AccessDenied`,
`DocumentTooLarge` and `Aborted` before reporting success. Compare inventory
using `await browser.documents()` and `await space.documents()`. Equal names
alone say nothing about matching content.

## One approval for both capabilities

Ask for at least one permission. Set each requested permission to `true`
and omit the others. The result contains only the requested handles.
The public client ID selects the application's allowed callback. No client
secret belongs in the browser.

```ts
// Inside a click handler for an app that needs both permissions
const { space, model } = unwrap(await connect({
  ...registration,
  space: true,
  model: true,
}))
```

One approval uses one account, one space and one access token. Each handle
can be disconnected or reconnected independently. Revoking a permission
in the account stops that capability. Revoking the token stops both.
The app decides whether to sync or send a prompt. If Intelligence is
unavailable, offer a separate space-only action.

## Intelligence

```ts
// In a separate user gesture, with the same registered client
const { model } = unwrap(await connect({ ...registration, model: true }))
const example = unwrap(await model.text('Write one short sentence using 你好.'))
model.disconnect()
```

This approval spends the user's model allowance. It grants no space access.
The application chooses what to send. Pass your issuer's HTTPS origin as
`server` for either capability. Neither authorizes arbitrary
actions on a personal runtime.

## Maps and standalone text

Open one board and share it across views. The SDK keeps one live Yjs
document per open board in this runtime. The app chooses the map names,
keys and values. The same example works with `@epicenter/bun`.

```ts
import * as browser from '@epicenter/browser'
import { sync, type AccountPeer } from '@epicenter/browser'
import { unwrap } from 'wellcrafted/result'

async function draw(peer?: AccountPeer) {
  await using board = unwrap(await browser.document('board').open())
  const shapes = board.map('positions')
  unwrap(shapes.set('circle', { center: [42, 84], radius: 8 }))
  unwrap(await board.whenSaved())
  if (peer) unwrap(await sync(board, peer))
  return shapes.entries()
}
```

Each key is a Yjs root attribute. Edits to different keys merge independently.
`set` replaces the entire value and `delete` removes it. Both return a Result.
`get` and `entries` return copies. Use `board.subscribe(redraw)` to refresh
views after local or incoming changes. Closing a handle revokes its maps
and subscriptions. Other handles stay live.

Use plain JSON with finite numbers, well-formed Unicode and up to 64 nested
containers. Avoid `__proto__` keys and `constructor` object properties.
Use a separate root for each map or collection. Reading unsupported values throws.

For a subtitle editor, store cue timings in a map and edit each caption as
plain text. Give each cue a stable ID so reordering leaves the text intact.

```ts
const film = unwrap(await browser.document('film').open())
const id = 'cue/42'
unwrap(film.map('timing').set(id, [100, 2500]))
const cue = film.text(id)
const displayed = cue.read()
// On an input event, pass the text the user edited and the new value.
unwrap(cue.replace(displayed, displayed + ' arrives'))
unwrap(await film.whenSaved())
unwrap(await film.close())
```

Use one replacement per input change. The SDK keeps the common prefix and
suffix and edits the span between them. Offline edits to different parts
can merge. If the displayed value is stale, `replace` returns `InvalidUpdate`.
Keep the draft and compare it with `cue.read()` before retrying. Use
`film.subscribe` to refresh other views. Reading formatted text or embedded
objects throws, and replacing them through this view fails.

Document handles expose no Yjs objects or raw update methods. Use
`sync` and `pull` for exchange. Incoming changes are checked on a temporary
copy. A subscription receives no arguments. Read the current values through
the handle when notified.

### Markdown export

The [rehearsal cue sheet](checks/cue-sheet.ts) stores each direction in a
collection row. The text is the row body. Fields identify its cue, order and
emphasis. Separate IDs preserve concurrent additions to the same cue.

```ts
import * as browser from '@epicenter/browser'
import { materialize } from '@epicenter/browser'
import { unwrap } from 'wellcrafted/result'

const workspace = browser.document('workspace')
await using handle = unwrap(await workspace.open())
unwrap(handle.map('settings').set('theme', 'dark'))
const notes = handle.collection('notes')
if (!notes.get('shopping')) {
  unwrap(notes.set('shopping', { pinned: true }))
  unwrap(notes.text('shopping').insert(0, 'Buy milk'))
}
unwrap(await handle.whenSaved())
const files = unwrap(materialize(handle))
files.get('workspace/settings/index.md')
files.get('workspace/notes/shopping.md')
```

`materialize(handle)` returns a map of relative paths to text for the current
in-memory state, including unsaved changes. It writes no files. Each named
root gets a folder and an `index.md` for its own fields and content. Immediate
node-valued attributes get their own files. Ordered children stay in the
body. Rich content and deeper nodes use JSON deltas. Reserved names such as
a child called `index`, mixed case and unsafe names use a tilde followed by
UTF-8 hex. Overlong names fail export. Exported files contain content only, without edit history.

## Typed Markdown records

Browser and Bun share this API on a connected space. Independent records
have their own storage and do not synchronize with document rows. Pass
optional field definitions to infer the TypeScript type
and check records on this client, including conflict values. The schema
stays local. Other writers can still save different fields.

```ts
import { field } from '@epicenter/browser'

const noteFields = { pinned: field.boolean() }
const notes = space.records('notes', noteFields)
const key = 'shopping'
const opened = await notes.get(key)
if (opened.error) throw Error(opened.error.message)
const base = opened.data
const next = base === null
  ? { fields: { pinned: true }, body: 'Buy milk.' }
  : { fields: { ...base.fields, pinned: true }, body: base.body }
const saved = await notes.write(key, { base, next })
if (saved.error?.name === 'Conflict') {
  console.log({ base, next, current: saved.error.current })
} else if (saved.error) throw Error(saved.error.message)
```

Keep the complete original value unchanged while editing. Use a separate
draft, including nested objects and arrays. A successful read of a missing
key gives null. Required fields must exist. Use TypeBox's `Type.Optional` for
optional fields. Extra metadata survives reads, so spread the original
fields when editing. Invalid fields give `InvalidRecord` on read or
`InvalidWrite` before sending a write.

For generic Markdown tools, `space.records('notes')` accepts any valid
Markdown fields. Here an empty file gives `{ fields: {}, body: '' }`.
`entries()` returns a Result containing all `[key, markdown]` pairs.
An invalid record or failed page fails the listing.

| Intent | base | next |
| --- | --- | --- |
| Create | null | Markdown |
| Replace | original Markdown | replacement Markdown |
| Delete | original Markdown | null |

The SDK reads current text before writing so hand-edited spacing can differ
from the canonical serializer. It compares the complete fields and body
and uses the exact bytes it read as the HTTP condition. A matching destination
is already confirmed. Changes after that read are checked by the server.
A changed record returns `Conflict` with a structured `current` or null
after deletion. A changed value rewrites frontmatter in the SDK format.
No revision, record handle or automatic merge is involved.

Serialize autosaves per key. On `Unconfirmed`, retain the proposal and read
the key again. Replaying an old create could restore a deleted file.

## Query a local SQLite file

In your dedicated module worker, import the worker entry. The page entry
above stays small. A browser profile and site origin own the files. No
Epicenter sign-in or OAuth approval is required. Use HTTPS or localhost.

```js
import { sqlite, removeSqlite } from '@epicenter/browser/worker'

const dbResult = await sqlite('index')
if (dbResult.error) throw Error(dbResult.error.message)
const db = dbResult.data
try {
  const rows = db.transaction(tx => {
    tx.exec('CREATE TABLE IF NOT EXISTS search(id TEXT PRIMARY KEY, title TEXT)')
    tx.run('INSERT OR REPLACE INTO search VALUES (?, ?)', ['one', 'Buy milk'])
    return tx.all('SELECT title FROM search ORDER BY title')
  })
  postMessage(rows)
} finally {
  const closed = db.close()
  if (closed.error) console.warn(closed.error.message)
}
```

Pass a name like `index` without a path or extension. Use 1–63 lowercase
ASCII letters, digits and hyphens starting with a letter. One worker at a
time can own a file. Workers need Web Locks and OPFS. Reuse the connection
while serving requests. Bind every `?` parameter. Only `exec` runs a script.
Bind integers outside the safe number range as `bigint`. They come back
as `bigint` too.

Use `@epicenter/browser/worker` from the same package as the page.
SQL and `db.transaction(tx => ...)` are synchronous. Use the supplied
driver `tx` inside the callback. A driver exception rolls back the
transaction and returns `SqliteFailed`. Returning a Wellcrafted `Err`
also rolls back and preserves the error. Returning `Ok` commits and
passes the Result through. Check the Result on the page before using
the rows in `data`.

Each origin shares storage across its pages and signed-in users. Separate
account data by verified identity. After closing a disposable database,
check the Result of `await removeSqlite('index')` to confirm its
contents and journals were cleared.
The directory and empty slots remain available for reuse. Site storage can
also be cleared or evicted. SQLite has no automatic synchronization.

Use `browser.document('tasks').open()` for an editable list. Rebuild a SQLite index
from that list. The two stores can share a name and remain independent.
