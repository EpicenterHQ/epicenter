# @epicenter/bun

Start with [collections](../browser/README.md#collections). Each row has JSON
fields and one collaborative text body. Browser and Bun use the same contract.

```ts
import * as bun from '@epicenter/bun'
import { field } from '@epicenter/bun'
import { unwrap } from 'wellcrafted/result'

const opened = await bun.document('board', {
  shapes: { x: field.number(), y: field.number(), width: field.number(), height: field.number() },
}).open()
if (opened.error) throw Error(opened.error.message)
await using board = opened.data
const shapes = board.collections.shapes
const id = crypto.randomUUID()
unwrap(shapes.create(id, { x: 0, y: 10, width: 40, height: 30 }))
unwrap(shapes.text(id).insert(0, 'Stage'))
unwrap(await board.whenSaved())
```

The name is the key within the Cloud space, not a display title or path.
Use 1–63 lowercase ASCII letters, digits or hyphens starting with a letter.
`bun.document('board', schema, { directory: './copies' })` uses
`./copies/board.sqlite`; `bun.documents({ directory: './copies' })` lists
those names. Without a directory the default is `.epicenter/documents`.
Moving a closed store to another directory keeps its name. Renaming its file
does not grant permission to sync the history under another name. Legacy
stores missing name metadata can still be read locally but not silently
paired to a Cloud key. For an already paired legacy store, stop all writers and
back up the database with its SQLite sidecars. Only if you independently know both
the original document name and its recorded destination, the one-time
`adoptLegacyDocumentName(path, { name, destination: { server, id } })` from
`@epicenter/bun/adapter` checks the binding and history before recording the name.
Use the original binding ID, not a space title. If in doubt, keep the store local.

Migrating from `localFor(home)`? Keep the old directory. Pass
`{ directory: join(home, '.epicenter', 'documents') }` as the third
argument of `document`, or use the corresponding SQLite directory as
the second argument of `sqlite`. For Markdown pass the collection directory itself.

| Capability | Storage under `.epicenter/` |
| --- | --- |
| `bun.document(name)` | `documents/<name>.sqlite` |
| `bun.markdown(".epicenter/records/books")` | `records/books/<key>.md` |
| `bun.sqlite(name)` | `sqlite/` |

`bun.documents()` lists local document names. `materialize(board)` produces
a [Markdown export](../browser/README.md#markdown-export) in memory. Nothing
is written to the independent records directory.

## Local persistence

`bun.document(name)` resolves the directory but does not open a database or contact a peer. Pass references to
`sync` or `pull` without keeping a handle open. Each `open()` acquires its own
disposable handle. Handles share one SQLite writer until the last close.
Collection mutations return synchronous Results. SQLite appends synchronously.
Scope exit awaits cleanup and throws on failure. Long-lived owners can instead
check `const { error } = await board.close()`. Check `await board.whenSaved()` for a portable local save confirmation.

After an append failure, keep the handle open and pause edits. Check
`const { error } = await board.retrySave()` to persist the current in-memory
snapshot in one SQLite transaction. If that fails, copy any unsaved text
before closing. Waiting for a save never retries it.

`bun.sqlite('index')` opens a separate SQL file. Check the Result from `db.close()`.
Use `db.transaction(tx => ...)` with the supplied synchronous driver.
A thrown exception or returned `Err` rolls back. Returning `Ok` commits
and passes the Result through.

## Independent Markdown records

```ts
import { field, markdown } from '@epicenter/bun'
import { unwrap } from 'wellcrafted/result'

const lessons = markdown('./data/lessons', { title: field.text() })
const base = unwrap(await lessons.get('today'))
const next = { fields: { ...base?.fields, title: 'Greetings' }, body: '你好' }
const result = await lessons.write('today', { base, next })
if (result.error?.name === 'Conflict') console.log(result.error.current)
else if (result.error) throw Error(result.error.message)
```

The SDK checks the previous value and atomically replaces the file. A
SQLite reservation in the collection directory coordinates SDK writers.
External editors do not participate in this lock. Use lowercase NFC file
stems with no leading dot, slash, backslash or surrounding whitespace.
`entries()` reads the collection. `write(key, { base, next: null })` deletes
the matching record. Remote `space.records(name)` follows the same
[write contract](../browser/README.md#typed-markdown-records) and stores
its own independent values.

## OAuth from Bun

A native public client needs an issuer that allows its exact loopback
callback. Ask the issuer administrator to register the origin
`http://127.0.0.1:45123` for the callback `http://127.0.0.1:45123/callback`.
Use the returned client ID below. The issuer must allow the requested scope.

```ts
import * as bun from '@epicenter/bun'
import * as cloud from '@epicenter/bun/cloud'
import { unwrap } from 'wellcrafted/result'

const registration = {
  clientId: 'your-registered-native-client',
  server: 'https://issuer.example',
  port: 45123,
  present(url: string) { console.log('Open in your browser', url) },
}
const { space, model } = unwrap(await cloud.connect({
  ...registration,
  space: true,
  model: true,
}))
const tasks = bun.document('tasks')
// Receive edits once, without uploading. For two-way exchange use bun.sync instead.
unwrap(await bun.pull(tasks, space))

console.log(unwrap(await model.text('Write one short sentence using 你好.')))
model.disconnect()
space.disconnect()
```

Request only what you need. For example, `cloud.connect({ ...registration,
model: true })` returns only `{ model }` on success. Use `space: true` instead
for space access alone. Omit unused flags rather than passing `false`.

The listener binds to IPv4 loopback for approval only. Choose an available
registered port and approve one request at a time. The SDK uses authorization
code with PKCE. Access lasts at most one hour in memory. Use `reconnect()`
to reopen approval for the same identity. Persistent refresh is disabled.

Connecting never starts synchronization. `present` receives a URL to show the user;
it does not receive the access token. The port is for the one-time browser redirect,
not document transfer. The first attempt binds the
SQLite replica to that destination before transmitting anything, even if
the network fails. A different destination returns `DestinationMismatch`.
Local or custom peer exchanges bind a replica to unmanaged peers instead.
Local data stays on disk when you disconnect. Use separate trusted roots
for different users.
