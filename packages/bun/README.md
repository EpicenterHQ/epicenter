# @epicenter/bun

Start with [collections](../browser/README.md#collections). Each row has JSON
fields and one collaborative text body. Browser and Bun use the same contract.

```ts
import { local } from '@epicenter/bun'
import { unwrap } from 'wellcrafted/result'

const opened = await local.document('board').open()
if (opened.error) throw Error(opened.error.message)
await using board = opened.data
const shapes = board.collection('shapes')
const id = crypto.randomUUID()
unwrap(shapes.set(id, { x: 0, y: 10, width: 40, height: 30 }))
unwrap(shapes.text(id).insert(0, 'Stage'))
unwrap(await board.whenSaved())
```

**Breaking change.** The SDK opens the existing collection databases.
Older Markdown databases stay untouched and are no longer accessible through this SDK.

Use `materialize(board)` for [Markdown export](../browser/README.md#markdown-export).
Document handles keep the underlying Yjs objects private.
The SQLite files live in `.epicenter/documents/yjs/`. List them with
`local.documents()`. Pass the reference or open handle to `pull` or
`sync`. To read a board without touching a local file, check the Result of
`await cloud.snapshot('board')`. It returns the name, generation and
detached V2 state bytes. This read does not change the generation of a local
replica. Use `board.subscribe(redraw)` to refresh views after changes.

## Local persistence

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

A handle opens a private document in `.epicenter/documents/yjs/` under the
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
const view = viewResult.data
console.log(view.generation, view.state.byteLength)

if (cloud.access === 'edit') {
  const tasksResult = await local.document('tasks').open()
  if (tasksResult.error) throw Error(tasksResult.error.message)
  await using tasks = tasksResult.data
  const incoming = await pull(tasks, cloud)
  if (incoming.error) throw Error(incoming.error.message)
  const items = tasks.collection('items')
  const id = crypto.randomUUID()
  const created = items.set(id, { done: false })
  if (created.error) throw Error(created.error.message)
  const title = items.text(id).insert(0, 'Buy milk')
  if (title.error) throw Error(title.error.message)
  const { error } = await sync(tasks, cloud)
  if (error) throw Error(error.message)
}
```

- Use `await local.documents()` and `await cloud.documents()` to list names separately.
- A snapshot reads into disposable memory. It has no editor methods and never
  opens a local draft. Read grants can also pull changes into a named SQLite editor.
- Edit grants can exchange once
  with `sync`. Both use the editor's name. Signing out leaves the file on disk.
  Choose the account and origin explicitly. An editor remembers neither.
  Reusing a file across accounts can forward all merged history. Use separate
  working directories for unrelated libraries and pin unattended jobs to a
  specific destination. Check both Results before reporting success.
- Two handles share a writer within the same local store. Another process
  cannot open the same SQLite file concurrently.
- Use `await using` for writable documents. A remote snapshot contains only
  detached bytes and metadata and requires no cleanup.

## Online records

Import `field` from `@epicenter/bun`.
`cloud.records('notes', { pinned: field.boolean() })` shares the
[typed Markdown API](../browser/README.md#typed-markdown-records) with Browser.
Use `cloud.records('notes')` for generic Markdown tools.
Check the result of `get(key)` before using `data.fields.pinned` and
`data.body`. Only null means missing. Read grants also permit `entries()`.
For edits, pass the unchanged original value as `base` to
`write(key, { base, next })`. A conflict returns the current Markdown value
or null. Keep your draft. Read again on an unconfirmed result.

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
