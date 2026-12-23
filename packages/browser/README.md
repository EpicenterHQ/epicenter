# @epicenter/browser

Build a browser app with a local document, then ask for Cloud sync or intelligence when the user chooses it. [Try the single-file example](https://sdk.epicenter.so/example) or [read its HTML](https://sdk.epicenter.so/example.txt). Cloud access is currently invite-only.

```sh
npm install @epicenter/browser
```

| When the app needs… | Open | Value |
| --- | --- | --- |
| A bounded set of records editable offline | `await local.document(name)` | `{ fields, body }` |
| Individual online Markdown files | `home.records(name)` | Exact file text |
| Many local rows, indexes or SQL | `await local.sqlite(name)` in the [existing worker entry](#query-a-local-sqlite-file) | SQL rows |

## Exchange once

```ts
import { local, connect, sync, ConfirmationRequired } from '@epicenter/browser'

const tasks = await local.document('tasks')

async function syncFromButton() {
  const account = await connect()
  try {
    await sync(tasks, account)
  } catch (error) {
    if (!(error instanceof ConfirmationRequired)) throw error
    if (!confirm('Combine all local tasks and their history with this account?')) return
    await error.approve()
    await sync(tasks, account)
  }
}
```

Open by name before login. Use 1–63 lowercase ASCII letters, digits and
hyphens starting with a letter. The same browser profile and site origin
share the same copy across paths and accounts. Opening it twice in one
runtime returns the same editor. Its `name` stays fixed.

Connecting grants access. Only `sync(tasks, account)` exchanges changes.
It receives missing changes and sends the local difference once. Retry
after a lost reply. Edits during a push may need another sync.
Use `pull(tasks, account)` to merge changes without uploading edits.

Both calls require confirmation before combining existing local history
with a first account or switching accounts. Show the user which account
will receive the data. Approval is single-use and records a choice on this
device. Retry the original operation after approval. If another tab changed
the choice, start again. Account exchange uses Web Locks across tabs.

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

Document operations still reject on failure. Both SDKs export `DocumentError`.
Use `detail.name` to handle a specific problem and rethrow anything else.

```ts
import { DocumentError } from '@epicenter/browser'

try {
  await tasks.set(key, task)
} catch (error) {
  if (!(error instanceof DocumentError) || error.detail.name !== 'FilenameConflict') throw error
  console.warn('Choose another filename for', error.detail.key)
}
```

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

Use `local.document('tasks')` for an editable list. Rebuild a SQLite index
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
This closes the document across tabs and removes its local history, including
unsent edits. Handle blocked deletion before claiming success. Other storage
and Cloud data remain intact. Use `tasks.delete(key)` to delete a single record
and sync that deletion.

`tasks.encodedSize()` measures current local Yjs state in bytes.
Cloud limits the merged document to 512 KiB. The limit includes retained history and edits from other replicas.
On `DocumentTooLarge`, keep the local copy. Export `doc.entries()`, shorten
large entries and sync again, or copy selected entries into a fresh document.
Deleting visible text may leave history. A refused merge leaves Cloud unchanged.

## Online features

Model calls return a Wellcrafted result. On failure, `error.name` identifies
the problem and `error.reason` still describes it. For example, handle
`DailyLimitReached` on either text or JSON requests. Only JSON requests can
report `InvalidJson` or `UnexpectedShape`.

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
