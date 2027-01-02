# @epicenter/browser

## 0.26.0 (2027-01-02)

Update the pinned dependency to `@epicenter/core` 0.22.0.

## 0.25.0 (2027-01-01)

Sync a local document directly with `space.document(name)` or a verified `http.document` endpoint. Live sync can watch for changes or poll. Pins Core 0.21.0.

## 0.24.4 (2027-01-01)

Pin Core 0.20.0 for screen-local builds. No browser API or storage changes.

## 0.24.3 (2027-01-01)

Pin Core 0.19.0. No changes to storage or sync.

## 0.24.2 (2027-01-01)

Pin Core 0.18.0 for the new action namespaces and handler contract. No browser storage or sync changes.

## 0.24.1 (2027-01-01)

Pin Core 0.17.0 for homes with path-mounted screens. No browser API changes.

## 0.24.0 (2027-01-01)

Breaking: remove `/worker` and its SQLite WASM bundle. Export existing OPFS data with the previous release before switching engines.

## 0.23.0 (2027-01-01)

Import `document`, `documents`, `removeDocument` and `blobs` directly, SQLite from `/worker`, and `connect`, `Space` and `Model` from `/cloud`. Replace `follow` with `keepSynced`. The standalone URL module exposes `cloud.connect`. Existing IndexedDB names stay unchanged.

## 0.22.0 (2026-12-31)

Declare collections with `local.document(name, schema)`. Read independently validated snapshots, edit fields with `create` and `patch`, and subscribe to one key or a collection.

Request space or model access with `cloud.connect`. Use `pull`, `sync` or `follow` with a space, Home actions or a custom exchange. Approval alone never syncs.

## 0.21.0 (2026-12-30)

**Breaking changes.**

Configure the registered client once with `const client = cloud(registration)`.
Use `client.connect()` for a space and Intelligence together. Use
`client.space()` or `client.model()` when only one permission is needed.

Start sync explicitly. The first
exchange binds its destination. Documents and SQLite use new local namespaces.
Replace collection `update` calls with `patch`. The shared engine lives in
Core. Host adapters import `@epicenter/browser/adapter`.

## 0.21.0-rc.3 (unpublished)

Use the same Wellcrafted 0.52.0 as Core and Bun. Apps using the SDK result types must update to 0.52.0. Includes opt-in OAuth data access and document destination binding.

## 0.20.0

Use `remote.connect({ data: true, intelligence: true })` to request both
permissions in one approval. The same method works on `createRemote({ server })`.
A successful result contains exactly the requested handles. Each permission
can be revoked independently. If Intelligence is unavailable, the combined
request grants neither permission. Offer a separate Data-only request.

Existing `remote.data()` and `remote.intelligence()` calls still work. Custom
servers need combined approval support before apps request both permissions.
TypeScript implementations of `Remote` must now provide `connect`.

## 0.19.0

Breaking change. Replace the standalone `connect()` and `intelligence()`
exports with `remote.data()` and `remote.intelligence()`. For an explicit
server, call those methods on `createRemote({ server })`. Existing local
documents, account handles and sync operations keep their behavior.

## 0.18.0

Use `remote.data()` and `remote.intelligence()` for independent Cloud approvals.
`createRemote({ server })` points both methods at another server.
Use `remote` for the default server. Custom servers must be HTTPS origins
or local HTTP origins. This also applies to `connect(server)` and
`intelligence(server)`.

Breaking type change. `Intelligence` now includes the approved handle's
`id`, `reconnect()` and `disconnect()`. Use `Pick<Intelligence, 'text'>`
for a component that only needs text generation.

## 0.17.0

Breaking change. Network calls never open approval windows. On
`NeedsConnection`, offer `reconnect()` on the affected handle. Reconnecting
does not replay any work. Use standalone `intelligence()` for model access.
Remove checks of `account.expires` and calls to `account.intelligence()`.
Model requests now distinguish `NeedsConnection` from `AccessDenied`
instead of returning `ApprovalExpired`.

## 0.16.2

Renew remembered Data and Intelligence approvals independently when a browser credential expires. Concurrent requests share one renewal. Reconnect from a user gesture if the browser blocks the approval window.

## 0.16.1

Use `account.removeDocument(name)` to reset a Cloud document. The result reports whether content was removed and the current generation. Local copies stay on the device.

## 0.16.0

Breaking change. Online records now return Markdown values with `fields`
and `body`. Pass the complete original value as `base` and a separate draft
as `next`. A missing key has a null base. Delete with a null next value.
Use `account.records(name, fields)` with the exported `field` helpers to
infer and validate fields. Use `account.records(name)` for generic Markdown.
Handle listing failures before iterating over `[key, value]` pairs.
Local documents, pull and sync keep their existing APIs.

## 0.15.0

Breaking change. Use `local.document(name)` for collections. The
`local.markdown` editor and format arguments on `documents` and
`removeDocument` are gone. Existing collection data stays in place.
Export any older Markdown documents with the previous SDK before upgrading.
Markdown export and receive-only `pull` remain available.

## 0.14.0

Breaking change. Use local.markdown(name) for existing Markdown data and
select 'markdown' when listing or removing those documents. Replace native
node access with the public editing methods. The internal storage helpers
are no longer exported.

Use local.document(name) for new collaborative collections. Open a handle
to edit row fields and collaborative text. Sync uses the yjs format and
requires a distinct Cloud name from existing Markdown documents.

## 0.13.0

Breaking change. Custom Cloud servers must implement the v1 JSON routes.
Use `changes()` to discover edits and deletions. A read grant can now
pull into a local document. Sending edits still requires an edit grant.
Use `atGeneration` with a fresh replica after a reset.

## 0.12.0

Breaking change. `local.document(name)` returns a reference. Pass it to
`sync` or `pull` directly, or check the Result of `await reference.open()`.
Check synchronous `set` and `delete` Results. Use `await handle.whenSaved()`
for local save confirmation. Scope writable handles with `await using`
or check the Result of `await handle.close()` when releasing them.

Named browser documents require Web Locks in a secure context. A competing
tab gets `DocumentBusy`. IndexedDB retains existing names and reads earlier
updates. Close older clients before upgrading to avoid competing writers.

## 0.11.0

Breaking change. Check Wellcrafted Results from document opens, writes,
deletes, commit barriers, inventory and SQLite operations. Local lookups stay
direct. In a transaction, use the supplied driver so SQL errors roll back.
An online Markdown conflict returns an error named `Conflict` with the current text. Account connections and renewals return Results.
A returned `Err` rolls back a SQLite transaction and preserves the error.
Custom exchanges retain their specific error types in `sync` and `pull`.

## 0.10.0

Breaking change. The app chooses the peer for each exchange. `sync` and
`pull` now return Wellcrafted Results. Check `error` before reporting success.
Remove `ConfirmationRequired` handlers. Local documents keep their current
names and edits, with no account checks or approval writes. A different
peer can receive previously merged history. Ask before enabling automatic
sync for a new connection.

## 0.9.0

Open one local document by name across sign-in, disconnect and reload.
Pass the account directly to `sync` or `pull`. Handle `ConfirmationRequired`
before combining existing histories. List names with `documents()` on each
side. Use `local.removeDocument(name)` for explicit device removal.

This breaks the old address and resume APIs. The new database names start
empty. No old stores are read, copied or deleted.

## 0.8.0

`cloud.document(name)` returns a reference synchronously. Open its existing
device copy with `await local.document(remote)`. Replace editor methods with
`await sync(doc, remote)` or `await pull(doc, remote)`. Both support another
open editor and a custom exchange. Automatic following is internal to Studio.
Deploy the incremental exchange endpoint before updating clients.

Cloud accepts up to 512 KiB per document including history. Oversize syncs
preserve local edits and report DocumentTooLarge.

## 0.7.3

Use `pull(doc, exchange)` to refresh without uploading local edits.

## 0.7.2

Exchange a local document once with `sync(doc, exchange)`. To send edits
automatically, use `follow(doc, { sync, watch })` and call the returned
function to stop. The watch stream is optional.

## 0.7.1

Browser and Studio now use the same document operations and IndexedDB
persistence. Reject malformed updates and responses arriving after local
storage failed. Existing device databases and application imports stay the same.

## 0.7.0

Use document.get, entries, set and delete for Markdown values. For live text
edits use document.node(key) and await document.committed(). The package
no longer exports Yjs. Use records.write(key, { base, next }) for online
files. Sync and refresh reject on failure. Open SQLite in a dedicated worker.
