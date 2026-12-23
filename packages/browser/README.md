# @epicenter/browser

Build a browser app with a local document, then ask for Cloud sync or intelligence when the user chooses it. [Try the single-file example](https://sdk.epicenter.so/example) or [read its HTML](https://sdk.epicenter.so/example.txt). Cloud access is currently invite-only.

```sh
npm install @epicenter/browser
```

| When the app needs… | Open | Value |
| --- | --- | --- |
| A bounded set of records editable offline | `await local.document(name)` or `await local.document(remote)` | `{ fields, body }` |
| Individual online Markdown files | `home.records(name)` | Exact file text |
| Many local rows, indexes or SQL | `await local.sqlite(name)` in the [existing worker entry](#query-a-local-sqlite-file) | SQL rows |

## Exchange once

```ts
import { local, connect, sync, pull } from '@epicenter/browser'

const cloud = await connect() // from a click
const remote = cloud.document('tasks')
const tasks = await local.document(remote)
await sync(tasks, remote)
```

The reference chooses a destination. Opening the editor uses IndexedDB alone.
The address includes the issuer, account and app identity, and document name.
Reopening it uses the same database as 0.7. A plain name like
`local.document('tasks')` opens a separate device document. Clearing site
data can erase either copy.

Each `sync` receives missing changes and sends the local difference once.
It waits for persistence and starts no background work. Retry after a lost
reply. Changes made during the push may need another sync.
Use `pull(tasks, remote)` for a read-only refresh. Both reject on failure.

The second argument can also be another open local document, or an exchange
function for a custom server. A named server reference has the shape
`{ address, exchange }`. Choose a stable, unique address without secrets.
Exchange accepts `{ stateVector, update? }` and `{ signal }` and returns a
Result containing `{ stateVector, update }` after persistence. Use base64 Yjs
V2 updates and base64 state vectors. Always exchange deletion information,
even when clocks match.

Only sync replicas intended to share their entire history. Your app chooses
the destination on every call. Keep the editor and reference together when
switching accounts. For an independent guest library, preview and copy
selected values instead. Markdown files from `records()` use explicit writes.

## A collaborative document

```ts
import { local, type Markdown } from '@epicenter/browser'

const tasks = await local.document('tasks')
const key = crypto.randomUUID()
const task = {
  fields: { title: 'Groceries', done: false },
  body: 'Buy **milk**.',
} satisfies Markdown

await tasks.set(key, task)
await tasks.set(key, { fields: { done: true } })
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
  function. Await writes for local durability. Check `storageFailed` if saving fails.
- `node(key)` returns the live body or `undefined`. Insert or delete plain text by
  character offset. Await `committed()` before reporting that native edits are
  saved locally. Reacquire the node if the record is deleted or replaced.

There is no automatic import. When copying values, the app decides which
keys to keep and how to handle deletions, conflicts and storage limits.
Copying Markdown values starts new collaborative histories.

## Exact online Markdown

```ts
import { connect, change } from '@epicenter/browser'

// Connect from a user gesture.
const home = await connect()
const notes = home.records('notes')
const key = 'shopping'
const base = await notes.get(key)
const next = base === null ? 'Buy milk.' : change(base, { set: { pinned: true } })
const result = await notes.write(key, { base, next })
if (!result.ok) {
  // Keep the draft alongside what the server found.
  console.log({ base, next, current: result.current })
}
```

`entries()` returns all `[key, text]` pairs. Use `read` and `stringify` for
structured values. Use `change` on an existing file to retain untouched lines.
Keep the exact text opened before editing as the base. A failed read rejects.
Only `null` means missing. An empty string is an existing empty file.

| Intent | base | next |
| --- | --- | --- |
| Create | null | text |
| Replace | original text | new text |
| Delete | original text | null |

Inside one transaction the Worker first confirms an already matching
destination. Otherwise it checks the base before applying the write. A
mismatch returns `{ ok: false, current }`, including `current: null` after a
deletion. Transport and permission failures reject.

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

const db = await local.sqlite('index')
try {
  db.exec('CREATE TABLE IF NOT EXISTS search(id TEXT PRIMARY KEY, title TEXT)')
  db.run('INSERT OR REPLACE INTO search VALUES (?, ?)', ['one', 'Buy milk'])
  postMessage(db.all('SELECT title FROM search ORDER BY title'))
} finally {
  db.close()
}
```

Pass a name like `index` without a path or extension. Use 1–63 lowercase
ASCII letters, digits and hyphens starting with a letter. One worker at a
time can own a file. Workers need Web Locks and OPFS. Reuse the connection
while serving requests. Bind every `?` parameter. Only `exec` runs a script.
Bind integers outside the safe number range as `bigint`. They come back
as `bigint` too. SQL and
`db.transaction(() => ...)` are synchronous. An exception rolls back the
transaction. Send results to the page. For a direct import in your own
worker use `https://sdk.epicenter.so/0.7.0/worker.js`.

Each origin shares storage across its pages and signed-in users. Separate
account data by verified identity. After closing a disposable database,
`await local.removeSqlite('index')` clears its contents and journals.
The directory and empty slots remain available for reuse. Site storage can
also be cleared or evicted. SQLite has no automatic synchronization.

Use `local.document('tasks')` for an editable guest list. A SQLite index
can be rebuilt from that list. The two stores can share a name and remain
independent. If you already know the user wants the connected list, open
that document directly. It already keeps its own local copy.

## Connect an account

Call from a button click on HTTPS or localhost. Sign-in and approval open in a popup. Catch cancellation and storage errors in the calling UI. Each account and site has a separate library. Connecting by itself leaves guest rows on the device.

Each grant covers one permission. Request data and model use separately. Use `epicenter.reconnect()` to renew data and keep the new model returned by `await model.reconnect()` to renew model access. Use the connection’s `accountURL` for a link to the trusted account page. The app receives no email address or Google identity.

For HTTPS sites requesting data, Epicenter can remember permission during the current sign-in. Credentials stay in memory for up to an hour. Call `reconnect()` from a user gesture after expiry or reload. The popup can close immediately when permission is remembered. Disconnect data in Epicenter to revoke access across devices.

```js
async function openTasks() {
  const home = await connect()
  const remote = home.document('tasks')
  const tasks = await local.document(remote)
  await pull(tasks, remote)
  return { id: home.id, tasks, remote }
}
```

Cloud limits the merged document to 512 KiB. The limit includes retained history and edits from other replicas.
On `DocumentTooLarge`, keep the local copy. Export `doc.entries()`, shorten
large entries and sync again, or copy selected entries into a fresh document.
Deleting visible text may leave history. A refused merge leaves Cloud unchanged.
Guest documents stay independent.

To reopen the device replica offline, save the space ID and use `await local.document(resume(id).document('tasks'))`. The ID grants no Cloud access. Keep the resumed connection and call its `reconnect()` from a click before syncing. Use `pull(tasks, remote)` for a download without sending edits.

## Online features

Use `epicenter.records('notes')` for online Markdown records. Choose one storage kind per name, using lowercase names such as `study-notes`. Use `const model = await epicenter.intelligence()` on the same account, or import `intelligence` and call `await intelligence()` without asking for data. Call `model.text()` or `model.json()` with the prompt. [See the examples](https://sdk.epicenter.so/).

## Check a release

From the repository root, run `bun run --cwd packages/browser release`.
Pass the absolute archive path to `sh packages/browser/checks/install.sh`.
It compiles a clean consumer with strict TypeScript in bundler and NodeNext modes.
Run `bun run --cwd packages/browser check:browser` with Playwright Chromium
and WebKit installed to verify persistence across reloads. Follow the
[release checks](https://github.com/EpicenterHQ/epicenter/tree/main/packages/core#releases) with a home that has exercised
that archive. Browser publishes under `next`. Recheck the registry version
and a real app before promoting the same bytes to `latest`.
