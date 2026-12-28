# @epicenter/browser

Build a browser app with a local document, then ask for Cloud sync or intelligence when the user chooses it. [Try the single-file example](https://sdk.epicenter.so/example) or [read its HTML](https://sdk.epicenter.so/example.txt). Cloud access is currently invite-only.

```sh
npm install @epicenter/browser
```

| When the app needs… | Open | Value |
| --- | --- | --- |
| Collaborative rows | `await local.document(name).open()` | Named collections of fields and text |
| Independent online records | `account.records(name, fields)` | Typed Markdown |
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

**Breaking change.** Use `local.document(name)` for collaborative data.
The SDK continues to open the same collection databases. Older Markdown
databases stay untouched and are no longer accessible through this SDK.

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
Local lookups, subscriptions and Markdown conversion stay direct.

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
An unexpected close reports `DocumentClosed`.
Check the synchronous Result of `set` and `delete` for rejected edits. Saving starts
automatically. Check `await handle.whenSaved()` before promising a local
save or releasing a handle when confirmation matters. It waits through edits
made before the call. Later edits may still be saving. Read `saveState` and
subscribe using `onSaveStateChange` for `saved`, `saving` and `failed` (with
`error`). Only a successful exchange confirms a peer received changes.

## Exchange once

```ts
import { local, remote, sync } from '@epicenter/browser'

const tasks = local.document('tasks')

// Connect on request. Show the account before enabling the Sync button.
const accountResult = await remote.data()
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

Check the Result from `reference.open()`, `remote.data()` and
`account.reconnect()` before using the handle in `data`. Check writes,
deletes, inventory, SQLite operations and online Markdown calls too.
A resolved promise alone does not confirm success. A stale Markdown
write returns a `Conflict` error with the current text.

Check `result.error` on every `sync` and
`pull`, including custom transports. Handle `NeedsConnection`, `AccessDenied`,
`DocumentTooLarge` and `Aborted` as appropriate.

Use `await local.documents()` and `await account.documents()` for separate
sorted lists of names. Neither opens a document. Local discovery requires
IndexedDB database enumeration. A local name can exist before its first
upload. Neither list tells you whether the contents match.

For deliberate replica transfers you can pass another local editor or a
custom exchange function instead of an account. Your app decides which
histories to combine. An exchange accepts `{ format: 'yjs', stateVector, update? }` and
`{ signal }` and returns a Result containing `{ stateVector, update }` after
persistence. Use base64 Yjs V2 updates and base64 state vectors. Always
exchange deletion information, even when clocks match.

## Maps and standalone text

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
Use a separate root for each map or collection. Reading unsupported values throws.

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

Document handles expose no Yjs objects or raw update methods. Use
`sync` and `pull` for exchange. Incoming changes are checked on a temporary
copy. A subscription receives no arguments. Read the current values through
the handle when notified.

### Markdown export

The [rehearsal cue sheet](checks/cue-sheet.ts) stores each direction in a
collection row. The text is the row body. Fields identify its cue, order and
emphasis. Separate IDs preserve concurrent additions to the same cue.

```ts
import { local, materialize } from '@epicenter/browser'
import { unwrap } from 'wellcrafted/result'

const workspace = local.document('workspace')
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

Browser and Bun share this API on a connected account. Pass the same field
definitions you use with Core's `defineData`. They infer the TypeScript type
and check records on this client, including conflict values. The schema
stays local. Other writers can still save different fields.

```ts
import { field } from '@epicenter/browser'

const noteFields = { pinned: field.boolean() }
const notes = account.records('notes', noteFields)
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

For generic Markdown tools, `account.records('notes')` accepts any valid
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

## Choose a server

Use `remote` for Epicenter Cloud or configure another compatible server once.
Creating a remote opens no window and transfers no data.
Pass an HTTPS origin, for example `https://home.example`. Local development
also accepts HTTP on localhost, 127.0.0.1 or [::1]. Omit credentials, paths,
queries and fragments. An invalid server returns `InvalidIssuer` when you
request access. Missing configuration never selects Cloud through this factory.

```ts
import { createRemote, remote, type Remote } from '@epicenter/browser'

const home = createRemote({ server: 'https://home.example' })

async function connectJournal(source: Remote = remote) {
  const { data: account, error } = await source.data()
  if (error) return error.message
  return account.id
}

// In the journal's Connect button handler
await connectJournal(home)
```

Use `home.connect` to request either permission or both on that server.
Separate approvals can select different accounts.
The successful handles are `Account` and `Intelligence`. Both expose `id`,
`reconnect()` and `disconnect()`. A helper that only generates text can
accept `Pick<Intelligence, 'text'>`.
Use `sync` or `pull` explicitly after checking the data Result.

## Connect an account

Call `remote.connect` on a button click on HTTPS or localhost. Omitted
permissions are off. Request at least one permission. Invalid requests
return an `InvalidRequest` error before opening a window.

```ts
const result = await remote.connect({ data: true, intelligence: true })
if (result.error) return result.error.message
const { data: account, intelligence: model } = result.data
```

Combined requests require a server that supports both permissions in one
approval. Success returns both handles for the same app identity. A failed
request returns neither. If the app works without Intelligence, offer a
separate button calling `remote.connect({ data: true })`. Never retry with
different permissions automatically. Connecting transfers no app data
and makes no model requests.

The existing `remote.data()` and `remote.intelligence()` methods still
return their individual handles directly inside the Result. Use `account.reconnect()` to
renew access for the same account and `remote.data()` after reload or to switch
accounts. The connection's `accountURL` links to the trusted account page.

Data and Intelligence are independent. Call `remote.intelligence()` on a click to
connect a model. An HTTPS site can remember either approval on the account.
Each handle keeps its own credential in memory. Only explicit connection
calls open windows, including when a credential expires during a long sync.

When an operation returns `NeedsConnection`, pause work and offer a Reconnect
button. In its click handler call `await account.reconnect()` or
`await model.reconnect()`. This opens the approval window, which can reuse
a remembered permission or ask for fresh consent. The handle stays bound
to the original account and model offer. Check the result before continuing.
A successful reconnect transfers no data and never replays a write or prompt.
Show the user what remains to sync and let them retry. A failed multi-step
sync may already have applied some changes. Treat `AccessDenied` as a
refusal of that operation. Do not loop on reconnect.

After reload, connect from a user action. Signing out ends access in that
session. Use `model.disconnect()` when leaving a model connection.

Call `account.disconnect()` to stop this connection. Revoke permissions
on the account site. Disconnect, expiry and reload leave local edits
available to anyone using this browser profile. Use separate profiles for
different people. Clearing site data or browser eviction can erase a copy.

Offer export and ask separately before `await local.removeDocument('tasks')`.
This closes handles here and removes local history, including
unsent edits. Another tab holding the lock prevents removal. Check the Result. On `RemovalPending`, close other tabs before
reopening the document. Other storage
and Cloud data remain intact. Use `tasks.collection('items').delete(key)` to delete a single record
and sync that deletion.

`tasks.encodedSize()` measures current local Yjs state in bytes.
Cloud limits the merged document to 4 MiB. The limit includes retained history and edits from other replicas.
On `DocumentTooLarge`, keep the local copy. Use `materialize(board)` for readable files. Split the content into smaller documents.
Deleting visible content may leave history. A refused merge leaves Cloud unchanged.

## Online features

Use `epicenter.records('notes', fields)` for typed online Markdown records.
Keys are case-sensitive. A leading dot is valid, but path segments `.`, `..`,
slashes, backslashes, control characters and keys over 240 UTF-8 bytes are refused.
Use `read`, `change` and `stringify` only for Markdown content. A record collection can share a name with a document. Use `const { data: model, error } = await remote.intelligence()` to connect a model without asking for data. Call `model.text()` or `model.json()` with the prompt. [See the examples](https://sdk.epicenter.so/).

## Check a release

From the repository root, run `bun run --cwd packages/browser release`.
Pass the absolute archive path to `sh packages/browser/checks/install.sh`.
It compiles a clean consumer with strict TypeScript in bundler and NodeNext modes.
Run `bun run --cwd packages/browser check:browser` with Playwright Chromium
and WebKit installed to verify persistence across reloads. Follow the
[release checks](https://github.com/EpicenterHQ/epicenter/tree/main/packages/core#releases) with a home that has exercised
that archive. Browser publishes under `latest` after the same checks as Core and Bun.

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

With edit access, `await cloud.removeDocument(name)` resets the Cloud copy
for this app and account. Confirm the destination before calling it. Every
device keeps its local copy. The request applies to the current document
under that name, even if another device just edited it.

```ts
const result = await cloud.removeDocument('board')
if (result.error) throw Error(result.error.message)
const { deleted, generation } = result.data
```

`deleted` is true when the server cleared stored content and advanced the
generation. An absent document returns false and its current generation.
If the reply is lost, check Cloud changes before retrying. A blind retry
could remove a newly created document with the same name.

After deletion, keep the old local copy separate. To reuse the name, open a
fresh local replica and pass `atGeneration(cloud, name, generation)` as the
peer to `sync`, using the generation reported by the server. Never retry
old edits automatically against the new generation.
