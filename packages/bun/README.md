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

Catch `DocumentError` from `@epicenter/bun` and check `error.detail.name` for
document failures. For example, `StorageBusy` means another connection holds
the file. See the [shared document API](../browser/README.md#a-collaborative-document).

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
using view = await cloud.snapshot('tasks')
console.log(view.entries())

if (cloud.access === 'edit') {
  using tasks = await local.document('tasks')
  await pull(tasks, cloud)
  await tasks.set(crypto.randomUUID(), { fields: { done: false }, body: 'Buy milk' })
  await sync(tasks, cloud)
}
```

- Use `await local.documents()` and `await cloud.documents()` to list names separately.
- A snapshot reads into disposable memory. It has no editor methods and never
  opens a local draft. Read grants can list names and take snapshots.
- Edit grants can pull changes into a named SQLite editor or exchange once
  with `sync`. Both use the editor's name. Signing out leaves the file on disk.
  For existing local history or a different account, handle
  `ConfirmationRequired` [as in the browser](../browser/README.md#exchange-once).
  Ask the operator before calling `await error.approve()` and retrying.
  Unattended scripts should stop when confirmation is required.
- Share the same open editor until its owner disposes it. Another process
  cannot open the same SQLite file concurrently. Stop after a storage error
  and reopen the file before continuing.
- `await tasks.materialize(folder)` writes one Markdown file per key. Use a
  dedicated folder. Matching files are replaced and other files are left alone.
