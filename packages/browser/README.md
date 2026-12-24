# @epicenter/browser

Build a browser app with a local document, then ask for Cloud sync or intelligence when the user chooses it. [Try the single-file example](https://sdk.epicenter.so/example) or [read its HTML](https://sdk.epicenter.so/example.txt). Cloud access is currently invite-only.

```sh
npm install @epicenter/browser
```

| When the app needs… | Open | Value |
| --- | --- | --- |
| Collaborative rows | `await local.document(name).open()` | Named collections of fields and text |
| An existing Markdown store | `await local.markdown(name).open()` | `{ fields, body }` |
| Independent online records | `home.records(name)` | Exact text |
| Many local rows, indexes or SQL | `await local.sqlite(name)` in the [existing worker entry](#query-a-local-sqlite-file) | SQL rows |

## Collections

Start with a document for the data you open and sync together. A collection
holds rows keyed by stable string IDs. Each row has JSON fields and one
collaborative plain-text body. Browser and Bun share the same API.

```ts
import { local, materialize } from '@epicenter/browser'
import { unwrap } from 'wellcrafted/result'

const floorPlan = local.document('floor-plan')
await using board = unwrap(await floorPlan.open())
const shapes = board.collection('shapes')
const id = crypto.randomUUID()
unwrap(shapes.set(id, { x: 10, y: 12, width: 40, height: 20, fill: 'red' }))
unwrap(shapes.text(id).insert(0, 'Entrance'))
unwrap(shapes.update(id, { x: 30 }))
unwrap(await board.whenSaved())
const file = unwrap(materialize(board)).get(`floor-plan/shapes/${id}.md`)
```

| Operation | Contract |
| --- | --- |
| `get(id)` | Detached `{ fields, body }`, or `undefined` |
| `entries()` | Detached ID and row pairs, with no guaranteed order |
| `set(id, fields)` | Create a row or replace all its fields, keeping existing text |
| `update(id, patch)` | Change only supplied fields on an existing row |
| `delete(id)` | Remove the row if present |
| `text(id)` | Bind to an existing row's body with `read()`, `insert(offset, text)` and `replace(expected, next)` |

Use `update` for edits to individual fields. Different fields merge independently.
A nested JSON value changes as a unit. Assign a unique ID at creation. Two
offline creations with the same ID compete for one row. Use UTF-16 offsets for
insertion. A text binding expires on row deletion or replacement. Missing rows
throw on binding. Mutations return Results. Use `board.subscribe(redraw)` for
all changes and `board.signal` to cancel UI listeners on close. Keep each root
dedicated to one model. The [drawing app](checks/drawing.ts) uses only collections.

`materialize` writes fields into front matter and the caption into the file
body for ordinary field names. See the export rules below for JSON fallbacks.

**Breaking change for existing applications.** Replace `local.yjs(name)` with
`local.document(name)`. Previous Markdown users must switch to
`local.markdown(name)`, `local.documents('markdown')` and
`local.removeDocument(name, 'markdown')`. Old files and cloud formats stay
in place. No data is copied between stores. Use `MarkdownHandle` and
`MarkdownReference` for the old API. Current `DocumentHandle` and
`DocumentReference` replace `YjsHandle` and `YjsReference`.

### Plain text editors

Name a document for its role. Use the session for edits and the named
document for sync, even after a session closes.

```ts
const notebook = local.document('notebook')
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
Local lookups, live nodes, subscriptions and Markdown conversion stay direct.

```ts
import { local } from '@epicenter/browser'

async function finish(key: string) {
  const { data: handle, error: openError } = await local.document('tasks').open()
  if (openError?.name === 'DocumentBusy') return 'Close the other tab and retry.'
  if (openError) throw Error(openError.message)
  await using tasks = handle
  const { error } = tasks.collection('items').update(key, { done: true })
  if (error) throw Error(error.message)
}
```

The examples stop on unexpected errors at the outermost boundary. In an app, propagate
the result or handle specific names like `StorageFailed` and `FilenameConflict`.

## References and handles

`local.document(name)` returns a synchronous, immutable `DocumentReference`.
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
Native nodes are live Yjs objects. Stop using them on failure or closure.
An unexpected close reports `DocumentClosed`.
Check the synchronous Result of `set` and `delete` for rejected edits. Saving starts
automatically. Check `await handle.whenSaved()` before promising a local
save or releasing a handle when confirmation matters. It waits through edits
made before the call. Later edits may still be saving. Read `saveState` and
subscribe using `onSaveStateChange` for `saved`, `saving` and `failed` (with
`error`). Only a successful exchange confirms a peer received changes.

## Exchange once

```ts
import { local, connect, sync } from '@epicenter/browser'

const tasks = local.document('tasks')

// Connect on request. Show the account before enabling the Sync button.
const accountResult = await connect()
if (accountResult.error) throw Error(accountResult.error.message)
const account = accountResult.data
async function syncFromButton() {
  const { error } = await sync(tasks, account)
  if (error) return error.message
  return 'Synced'
}
```

Open by name before login. Use 1–63 lowercase ASCII letters, digits and
hyphens starting with a letter. The same browser profile and site origin
share the same copy across paths and accounts. Opening it twice in one
runtime gives each caller a separate handle to the same live data.
Closing a handle releases its subscriptions. The last handle closes the store.
Keep native nodes within their handle’s lifetime.

Connecting grants access without transferring a document.
`sync(tasks, account)` receives missing changes and sends the local difference once. Retry
after a lost reply. Edits during a push may need another sync.
Use `pull(tasks, account)` to merge changes without uploading edits.

**Choose the peer in your app.** A document remembers no account. Both
operations merge history immediately, including deletions. A later sync
to another account can forward everything you pulled. Show the destination
and explain what will be shared before the user starts. On a shared machine,
use separate browser profiles. Disconnect leaves the local copy readable.

For automatic sync, enable it for the chosen connection after a successful
manual exchange. Stop on disconnect. A fresh connection needs a fresh choice.
`account.reconnect()` renews only the same account. Avoid overlapping work
in your scheduler. The SDK takes no cross-tab lock around network calls.

**Upgrading from 0.11.0** keeps existing named IndexedDB databases.
Check the Result from `reference.open()`, `connect()` and
`account.reconnect()` before using the handle in `data`. Check writes,
deletes, inventory, SQLite operations and online Markdown calls too.
A resolved promise alone does not confirm success. A stale Markdown
write returns a `Conflict` error with the current text.

If you are coming from 0.9, remove the confirmation handler. The SDK
ignores old approval metadata. Check `result.error` on every `sync` and
`pull`, including custom transports. Handle `AccessDenied`,
`DocumentTooLarge` and `Aborted` as appropriate.

Use `await local.documents()` and `await account.documents()` for separate
sorted lists of names. Neither opens a document. Local discovery requires
IndexedDB database enumeration. A local name can exist before its first
upload. Neither list tells you whether the contents match.

For deliberate replica transfers you can pass another local editor or a
custom exchange function instead of an account. Your app decides which
histories to combine. An exchange accepts `{ stateVector, update? }` and
`{ signal }` and returns a Result containing `{ stateVector, update }` after
persistence. Use base64 Yjs V2 updates and base64 state vectors. Always
exchange deletion information, even when clocks match.

## Advanced Yjs access

Open one board and share it across views. The SDK keeps one live Yjs
document per open board in this runtime. The app chooses the map names,
keys and values. The same example works with `@epicenter/bun`.

```ts
import { local, sync, type AccountPeer } from '@epicenter/browser'
import { unwrap } from 'wellcrafted/result'

async function draw(peer?: AccountPeer) {
  await using board = unwrap(await local.document('board').open())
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
Keep shared Yjs types in separate roots. Reading unsupported values throws.

For a subtitle editor, store cue timings in a map and edit each caption as
plain text. Give each cue a stable ID so reordering leaves the text intact.

```ts
const film = unwrap(await local.document('film').open())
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

Editors with custom Yjs types can still use `state()` for a detached V2
snapshot and `subscribe(listener)` for private update bytes. `apply(bytes)`
accepts a snapshot or a delta whose dependencies are present. Incoming
updates are checked on a temporary copy before reaching the live document.
Local map and text writes skip that full-document copy.

### Native editing and Markdown export

The [rehearsal cue sheet](checks/cue-sheet.ts) edits nested nodes and bold
text in the live document. The handle owns persistence and cleanup. The
document is the actual shared `@y/y` instance, with no persistence methods
added. This example also works from `@epicenter/bun`.

```ts
import { local, materialize } from '@epicenter/browser'
import * as Y from '@y/y'
import { unwrap } from 'wellcrafted/result'

const workspace = local.document('workspace')
await using handle = unwrap(await workspace.open())
const { doc } = handle
doc.get('settings').setAttr('theme', 'dark')
const notes = doc.get('notes')
if (notes.getAttr('shopping') === undefined) {
  const note = new Y.Node('note')
  doc.transact(() => {
    notes.setAttr('shopping', note)
    note.insert(0, 'Buy milk')
  })
}
unwrap(await handle.whenSaved())
const files = unwrap(materialize(handle))
files.get('workspace/settings/index.md')
files.get('workspace/notes/shopping.md')
```

Use native access only with trusted editor code. The SDK checks the getter
at access time. Previously obtained references remain ordinary mutable Yjs
objects shared by other handles. Detach bindings and stop using those objects
before closing, and pause all native edits while saving has failed. Use
`handle.retrySave()` to recover. Native SQLite writes can throw synchronously.
Never destroy the shared document or apply incoming bytes to it directly.
Use `handle.apply(bytes)` or `sync` so malformed updates are checked first.
TypeScript exposes a small structural type because rc.31 has incomplete
declarations. Narrow with `doc instanceof Y.Doc` for the full binding API.

`materialize(handle)` returns a map of relative paths to text for the current
in-memory state, including unsaved changes. It writes no files. Each named
root gets a folder and an `index.md` for its own fields and content. Immediate
node-valued attributes get their own files. Ordered children stay in the
body. Rich content and deeper nodes use JSON deltas. Reserved names such as
a child called `index`, mixed case and unsafe names use a tilde followed by
UTF-8 hex. Overlong names fail export. Keep the binary snapshot for history.

Local Yjs and Markdown stores are separate. List boards with
`local.documents()` and remove only the browser copy with
`local.removeDocument('board')`. Pass `'markdown'` to discovery and removal for the legacy store. Cloud has one format per document name and generation.
Check `row.format === 'yjs'` in `cloud.changes()` before choosing an editor.
A record collection can independently use the same name.

## Legacy Markdown documents

```ts
import { local, type Markdown } from '@epicenter/browser'

const tasksResult = await local.markdown('tasks').open()
if (tasksResult.error) throw Error(tasksResult.error.message)
await using tasks = tasksResult.data
const key = crypto.randomUUID()
const task = {
  fields: { title: 'Groceries', done: false },
  body: 'Buy **milk**.',
} satisfies Markdown

const created = tasks.set(key, task)
if (created.error) throw Error(created.error.message)
const updated = tasks.collection('items').update(key, { done: true })
if (updated.error) throw Error(updated.error.message)
const saved = await tasks.whenSaved()
if (saved.error) throw Error(saved.error.message)
for (const [key, { fields, body }] of tasks.entries()) {
  console.log(key, fields.title, body)
}
```

Generate the key once before the first edit. Use unique IDs for independently
created records. Two offline creations under the same key can compete for a
single node. Edits to an already shared node merge.

- `get(key)` returns a detached value or `undefined`. The key stays outside
  the value, even with fields named `body` or `id`.
- `set` patches only supplied fields. A nested JSON object is one field.
  `undefined` removes a field and `null` stores JSON null. A missing record
  requires a complete value. `delete(key)` removes the record.
- `subscribe(listener)` reports in-memory changes and returns an unsubscribe
  function. Save notifications are separate from content changes.
- `node(key)` returns the live body or `undefined`. Insert or delete plain text by
  character offset. After a native edit, check `(await tasks.whenSaved()).error`
  before reporting success. Reacquire the node if the record is deleted or replaced.

There is no automatic import. When copying values, the app decides which
keys to keep and how to handle deletions, conflicts and storage limits.
Copying Markdown values starts new collaborative histories.

## Exact online Markdown

```ts
import { connect, change } from '@epicenter/browser'

// Connect from a user gesture.
const homeResult = await connect()
if (homeResult.error) throw Error(homeResult.error.message)
const home = homeResult.data
const notes = home.records('notes')
const key = 'shopping'
const baseResult = await notes.get(key)
if (baseResult.error) throw Error(baseResult.error.message)
const base = baseResult.data
const next = base === null ? 'Buy milk.' : change(base, { set: { pinned: true } })
const result = await notes.write(key, { base, next })
if (result.error?.name === 'Conflict') {
  // Keep the draft alongside what the server found.
  console.log({ base, next, current: result.error.current })
} else if (result.error) console.warn(result.error.message)
```

A successful `await notes.entries()` puts all `[key, text]` pairs in `data`. Use `read` and `stringify` for
structured values. Use `change` on an existing file to retain untouched lines.
Keep the exact text opened before editing as the base. A failed read returns an error.
Only successful `data: null` means missing. An empty string is an existing empty file.

| Intent | base | next |
| --- | --- | --- |
| Create | null | text |
| Replace | original text | new text |
| Delete | original text | null |

Inside one transaction the Worker first confirms an already matching
destination. Otherwise it checks the base before applying the write. A
mismatch returns a `Conflict` error with `current`, including `current: null` after a
deletion. Transport and permission failures return their own errors.

Serialize autosaves per key. On `Unconfirmed`, retain the proposal and read
the key again. A matching destination confirms the desired state. If it
differs, reconcile before sending another write. Content comparison cannot
distinguish a never-created file from one created and subsequently deleted.
Automatically replaying an old create could restore a deleted file.

## Query a local SQLite file

In your dedicated module worker, import the worker entry. The page entry
above stays small. A browser profile and site origin own the files. No
Epicenter sign-in or Cloud grant is required. Use HTTPS or localhost.

```js
import { local } from '@epicenter/browser/worker'

const dbResult = await local.sqlite('index')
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
check the Result of `await local.removeSqlite('index')` to confirm its
contents and journals were cleared.
The directory and empty slots remain available for reuse. Site storage can
also be cleared or evicted. SQLite has no automatic synchronization.

Use `local.document('tasks').open()` for an editable list. Rebuild a SQLite index
from that list. The two stores can share a name and remain independent.

## Connect an account

Call `connect()` from a button click on HTTPS or localhost. The popup asks for
data access. Ask for intelligence separately. Use `account.reconnect()` to
renew access for the same account and `connect()` after reload or to switch
accounts. The connection's `accountURL` links to the trusted account page.

Call `account.disconnect()` to stop this connection. Revoke permissions
on the account site. Disconnect, expiry and reload leave local edits
available to anyone using this browser profile. Use separate profiles for
different people. Clearing site data or browser eviction can erase a copy.

Offer export and ask separately before `await local.removeDocument('tasks')`.
This closes handles here and removes local history, including
unsent edits. Another tab holding the lock prevents removal. Check the Result. On `RemovalPending`, close other tabs before
reopening the document. Other storage
and Cloud data remain intact. Use `tasks.delete(key)` to delete a single record
and sync that deletion.

`tasks.encodedSize()` measures current local Yjs state in bytes.
Cloud limits the merged document to 4 MiB. The limit includes retained history and edits from other replicas.
On `DocumentTooLarge`, keep the local copy. Export `board.state()` for generic
Yjs or `doc.entries()` for Markdown. Split the content into smaller documents.
Deleting visible content may leave history. A refused merge leaves Cloud unchanged.

## Online features

Use `epicenter.records('notes')` for online strings, including serialized JSON.
Keys are case-sensitive. A leading dot is valid, but path segments `.`, `..`,
slashes, backslashes, control characters and keys over 240 UTF-8 bytes are refused.
Use `read`, `change` and `stringify` only for Markdown content. A record collection can share a name with a document. Use `const { data: model, error } = await epicenter.intelligence()` on the same account, or import `intelligence` and call `await intelligence()` without asking for data. Call `model.text()` or `model.json()` with the prompt. [See the examples](https://sdk.epicenter.so/).

## Check a release

From the repository root, run `bun run --cwd packages/browser release`.
Pass the absolute archive path to `sh packages/browser/checks/install.sh`.
It compiles a clean consumer with strict TypeScript in bundler and NodeNext modes.
Run `bun run --cwd packages/browser check:browser` with Playwright Chromium
and WebKit installed to verify persistence across reloads. Follow the
[release checks](https://github.com/EpicenterHQ/epicenter/tree/main/packages/core#releases) with a home that has exercised
that archive. Browser publishes under `next`. Recheck the registry version
and a real app before promoting the same bytes to `latest`.

## Cloud over HTTP

Generate types from the [OpenAPI contract](https://auth.epicenter.so/openapi.json).

```sh
bunx openapi-typescript https://auth.epicenter.so/openapi.json -o cloud.d.ts
```

Send the grant as a bearer token. Use records for independent values.
A write includes the previous string as `base` (null for creation) and
the replacement as `next`. A 409 lets you reconcile a concurrent edit.
Document sync carries base64 Yjs data. Generated HTTP clients handle the
JSON envelope. Merging changes still requires a compatible Yjs implementation.

Call `await cloud.changes(after, 100)` starting at zero. Check the Result,
process `data.documents`, then save `data.cursor` per account and space.
Repeat while `data.hasMore`. Each document appears at its latest revision,
including deleted documents. An index document can hold child names so you
open only the children you need. Each child syncs independently.

After deletion, keep the old local copy separate. To reuse the name, open a
fresh local replica and pass `atGeneration(cloud, name, generation)` as the
peer to `sync`, using the generation reported by the server. Never retry
old edits automatically against the new generation.
