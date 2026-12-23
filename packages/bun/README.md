# @epicenter/bun

Edit a local document from a Bun script. Use the same one-shot exchange as
[`@epicenter/browser`](../browser/README.md). No Studio server is required.

```ts
import { local } from '@epicenter/bun'

using tasks = await local.document('tasks')
await tasks.set(crypto.randomUUID(), { fields: { done: false }, body: 'Buy milk' })
console.log(tasks.entries())
```

A name opens a private document in `.epicenter/documents/local/` under the
working directory at import time. `local.sqlite('index')` opens a separate SQL
file in `.epicenter/apps/local/`. Close that connection with `db.close()`.

## Work with an existing site

Sign in with the [Core CLI](../core/README.md#cloud-grants-invite-only-pilot).
For the example, use `epicenter login --origin https://tasks.bradenwong.com --access edit`
and pass the returned account ID as the first script argument.

```ts
import { connect, local, pull, sync } from '@epicenter/bun'

const cloud = await connect({
  account: Bun.argv[2]!,
  origin: 'https://tasks.bradenwong.com',
})
const remote = cloud.document('tasks')
using tasks = await local.document(remote)
await pull(tasks, remote)
console.log(tasks.entries())

if (cloud.access === 'edit') {
  await tasks.set(crypto.randomUUID(), { fields: { done: false }, body: 'Buy milk' })
  await sync(tasks, remote)
}
```

- `connect` verifies one credential. `cloud.document` returns an address and
  exchange function immediately. Opening the editor makes no network request.
- A read grant opens an isolated in-memory snapshot. It cannot open a script's
  pending edits or upload them. Edit grants reopen a durable replica under
  `.epicenter/documents/scripts/<app-id>/`. Studio's scheduled replica stays
  separate. Signing out leaves saved files on disk.
- `pull(local, peer)` receives changes. `sync(local, peer)` also sends the
  difference. Neither keeps running. A peer can also be another open editor or
  a custom exchange. Choose peers deliberately because sync shares history.
- Share the same open editor until its owner disposes it. Another process
  cannot open the same SQLite file concurrently. Stop after a storage error
  and reopen the file before continuing.
- `await tasks.materialize(folder)` writes one Markdown file per key. Use a
  dedicated folder. Matching files are replaced and other files are left alone.
