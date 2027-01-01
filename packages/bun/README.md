# @epicenter/bun

Start with [collections](../browser/README.md#collections). Each row has JSON
fields and one collaborative text body. Browser and Bun use the same contract.

```ts
import { field, local } from '@epicenter/bun'
import { unwrap } from 'wellcrafted/result'

const opened = await local.document('board', {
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

`local` uses the working directory at import time. Use `localFor(home)` for
an explicit, trusted root. The SDK creates a fresh layout under that root.
Earlier layouts remain untouched.

| Capability | Storage under `.epicenter/` |
| --- | --- |
| `local.document(name)` | `documents/<name>.sqlite` |
| `local.records(name)` | `records/<name>/<key>.md` |
| `local.sqlite(name)` | `sqlite/` |

`local.documents()` lists local document names. `materialize(board)` produces
a [Markdown export](../browser/README.md#markdown-export) in memory. Nothing
is written to the independent records directory.

## Local persistence

`local.document(name)` creates a reference without I/O. Pass references to
`sync` or `pull` without keeping a handle open. Each `open()` acquires its own
disposable handle. Handles share one SQLite writer until the last close.
Collection mutations return synchronous Results. SQLite appends synchronously.
Scope exit awaits cleanup and throws on failure. Long-lived owners can instead
check `const { error } = await tasks.close()`. Check `await tasks.whenSaved()` for a portable local save confirmation.

After an append failure, keep the handle open and pause edits. Check
`const { error } = await tasks.retrySave()` to persist the current in-memory
snapshot in one SQLite transaction. If that fails, copy any unsaved text
before closing. Waiting for a save never retries it.

`local.sqlite('index')` opens a separate SQL file. Check the Result from `db.close()`.
Use `db.transaction(tx => ...)` with the supplied synchronous driver.
A thrown exception or returned `Err` rolls back. Returning `Ok` commits
and passes the Result through.

## Independent Markdown records

```ts
import { field, localFor } from '@epicenter/bun'
import { unwrap } from 'wellcrafted/result'

const home = localFor('/path/to/an/isolated/home')
const lessons = home.records('lessons', { title: field.text() })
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
callback, for example `http://127.0.0.1:45123/callback`. Register that URI
before using this driver. The issuer must also allow the requested scope.

```ts
import { cloud, local, pull, sync } from '@epicenter/bun'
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
const tasks = local.document('tasks')
const syncNow = () => sync(tasks, space)
const receiveOnly = () => pull(tasks, space)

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

Connecting never starts synchronization. Call `syncNow()` or `receiveOnly()`
before disconnecting and inspect the Result. The first attempt binds the
SQLite replica to that destination before transmitting anything, even if
the network fails. A different destination returns `DestinationMismatch`.
Local or custom peer exchanges bind a replica to unmanaged peers instead.
Local data stays on disk when you disconnect. Use separate trusted roots
for different users.
