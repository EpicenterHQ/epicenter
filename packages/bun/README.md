# @epicenter/bun

Start with [collections](../browser/README.md#collections). Each row has JSON
fields and one collaborative text body. Browser and Bun use the same contract.

```ts
import { local } from '@epicenter/bun'
import { unwrap } from 'wellcrafted/result'

await using board = unwrap(await local.document('board').open())
const shapes = board.collection('shapes')
const id = crypto.randomUUID()
unwrap(shapes.set(id, { x: 0, y: 10, width: 40, height: 30 }))
unwrap(shapes.text(id).insert(0, 'Stage'))
unwrap(await board.whenSaved())
```

**Breaking change.** Use `local.document` for the former `local.yjs` store.
Switch old Markdown calls to `local.markdown` and `local.documents('markdown')`.
The databases stay in place.

For [native editing and Markdown export](../browser/README.md#native-editing-and-markdown-export),
use `board.doc` and `materialize(board)`. Release native bindings before closing.
Custom Yjs editors can use `state()` and `apply(bytes)` for V2 updates.
The SQLite files live in `.epicenter/documents/yjs/`. List them with
`local.documents()`. Pass the reference or open handle to `pull` or
`sync`. To read a board without touching a local file, check the Result of
`await cloud.snapshot('board', 'yjs')`. It returns the name, generation and
detached V2 state bytes. This read does not change the generation of a local
replica. Use `board.subscribe(bytes => ...)` to receive individual updates.
The original `cloud.snapshot(name)` still provides a disposable Markdown view
with `materialize`.

## Markdown documents

Edit a local document from a Bun script. Use the same one-shot exchange as
[`@epicenter/browser`](../browser/README.md). No Studio server is required.
Check `result.error` before reading `result.data`. The CLI examples stop on failure.

```ts
import { local } from '@epicenter/bun'

const tasksResult = await local.markdown('tasks').open()
if (tasksResult.error) throw Error(tasksResult.error.message)
await using tasks = tasksResult.data
const created = tasks.set(crypto.randomUUID(), { fields: { done: false }, body: 'Buy milk' })
if (created.error) throw Error(created.error.message)
console.log(tasks.entries())
```

`local.document(name)` creates a reference without I/O. Pass references to
`sync` or `pull` without keeping a handle open. Each `open()` acquires its own
disposable handle. Handles share one SQLite writer until the last close.
`set` and `delete` return synchronous Results. SQLite appends synchronously.
Scope exit awaits cleanup and throws on failure. Long-lived owners can instead
check `const { error } = await tasks.close()`. Check `await tasks.whenSaved()` for a portable local save confirmation.

After an append failure, keep the handle open and pause edits. Check
`const { error } = await tasks.retrySave()` to persist the current in-memory
snapshot in one SQLite transaction. If that fails, copy any unsaved text
before closing. Waiting for a save never retries it.

A handle opens a private document in `.epicenter/documents/local/` under the
working directory at import time. `local.sqlite('index')` opens a separate SQL
file in `.epicenter/apps/local/`. Check the Result from `db.close()`.
Use `db.transaction(tx => ...)` with the supplied synchronous driver.
A thrown exception or returned `Err` rolls back. Returning `Ok` commits
and passes the Result through.

## Work with an existing site

Sign in with the [Core CLI](../core/README.md#cloud-grants-invite-only-pilot).
For the example, use `epicenter login --origin https://tasks.bradenwong.com --access edit`
and pass the returned account ID as the first script argument.

```ts
import { connect, local, pull, sync } from '@epicenter/bun'

const cloudResult = await connect({
  account: Bun.argv[2]!,
  origin: 'https://tasks.bradenwong.com',
})
if (cloudResult.error) throw Error(cloudResult.error.message)
const cloud = cloudResult.data
const viewResult = await cloud.snapshot('tasks')
if (viewResult.error) throw Error(viewResult.error.message)
using view = viewResult.data
console.log(view.entries())

if (cloud.access === 'edit') {
  const tasksResult = await local.markdown('tasks').open()
  if (tasksResult.error) throw Error(tasksResult.error.message)
  await using tasks = tasksResult.data
  const incoming = await pull(tasks, cloud)
  if (incoming.error) throw Error(incoming.error.message)
  const created = tasks.set(crypto.randomUUID(), { fields: { done: false }, body: 'Buy milk' })
  if (created.error) throw Error(created.error.message)
  const { error } = await sync(tasks, cloud)
  if (error) throw Error(error.message)
}
```

- Use `await local.documents('markdown')` and `await cloud.documents()` to list names separately.
- A snapshot reads into disposable memory. It has no editor methods and never
  opens a local draft. Read grants can also pull changes into a named SQLite editor.
- Edit grants can exchange once
  with `sync`. Both use the editor's name. Signing out leaves the file on disk.
  Choose the account and origin explicitly. An editor remembers neither.
  Reusing a file across accounts can forward all merged history. Use separate
  working directories for unrelated libraries and pin unattended jobs to a
  specific destination. Check both Results before reporting success.
- Upgrading to 0.4 keeps existing SQLite files. Check the Result from
  opening a document, connecting, taking a snapshot or exporting Markdown.
  Use `await using` for writable documents and `using` for read-only snapshots.
  If upgrading from 0.2, remove the confirmation handler. Old approval
  metadata is ignored.
- Share the same open editor until its owner disposes it. Another process
  cannot open the same SQLite file concurrently. Stop after a storage error
  and reopen the file before continuing.
- `await tasks.materialize(folder)` writes one Markdown file per key. Use a
  dedicated folder. Matching files are replaced and other files are left alone.
  Check the returned Result before reporting that the export finished.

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
