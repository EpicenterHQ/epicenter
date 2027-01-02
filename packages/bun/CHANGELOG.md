# @epicenter/bun

## 0.16.0 (2027-01-02)

Update the pinned dependency to `@epicenter/core` 0.22.0.

## 0.15.0 (2027-01-01)

Use `directory(path)` for read-only files and `markdown(path).sources` for exact Markdown in schema-free folders. Sync with a single document endpoint. Pins Core 0.21.0.

## 0.14.4 (2027-01-01)

Pin Core 0.20.0 for screen-local builds. No Bun API or storage changes.

## 0.14.3 (2027-01-01)

Pin Core 0.19.0. No changes to storage.

## 0.14.2 (2027-01-01)

Pin Core 0.18.0 for the new action namespaces and handler contract. No Bun storage changes.

## 0.14.1 (2027-01-01)

Pin Core 0.17.0 for homes with path-mounted screens. No storage changes.

## 0.14.0 (2027-01-01)

Breaking: remove `sqlite`, SQL types and adapter helpers. Open app databases with `bun:sqlite`. Document storage is unchanged.

## 0.13.0 (2027-01-01)

Use `document`, `documents`, `markdown` and `sqlite` instead of `local` and `localFor`. Import Cloud from `/cloud` and replace `follow` with `keepSynced`. New replicas persist their logical name. Verify legacy store identity before any exchange; moving a file is not a rename.

## 0.12.0 (2026-12-31)

Open typed collections with `local.document(name, schema)`. Read independent snapshots, patch declared fields without replacing unknown metadata, and subscribe to individual keys. Request specific capabilities with `cloud.connect`.

## 0.11.0 (2026-12-30)

**Breaking changes.**

Configure the registered client once with `const client = cloud(registration)`.
Use `client.connect()` for a space and Intelligence together. Use
`client.space()` or `client.model()` when only one permission is needed.

Bun now depends directly on Core. Use `localFor(home)` to choose an isolated
root, `local.records(name)` for independent Markdown files and `patch` to
edit document fields. SQLite persists document destinations. Use registered
loopback OAuth clients with a fixed callback port. Host adapters
import `@epicenter/bun/adapter`.

## 0.11.0-rc.1 (unpublished)

Use the OAuth-capable Browser candidate and matching Core with Wellcrafted 0.52.0.

## 0.10.2

Pin Browser 0.20.0 so apps using that version and Bun share one document
registry. Mixing Browser versions can make sync reject a local SQLite
document. Core stays at 0.12.1.

## 0.10.1

Keep document page types independent of internal Browser declarations.
Existing injected transports need no new read methods. Pin Core 0.12.1
and Browser 0.19.0.

## 0.10.0

Breaking change. Handle `NeedsConnection` for missing, expired or revoked
Cloud credentials and `AccessDenied` for insufficient permission. Connect
again after CLI login. No operation is retried automatically. This version
pins Core 0.12.0 and Browser 0.18.0.

## 0.9.1

Add `account.removeDocument(name)` for Cloud edit grants. The method matches Browser and leaves local SQLite copies intact. Pin Core 0.10.1 and Browser 0.16.1.

## 0.9.0

Connected accounts now support the same typed Markdown records as Browser.
Use `account.records(name, fields)` with `field` from this package or
`account.records(name)` for generic tools. Keep the original Markdown
as the base for each conditional write. This version pins Core 0.10.0
and Browser 0.16.0. Review their breaking changes before upgrading.

## 0.8.0

Breaking change. Use `local.document(name)` for collections. The
`local.markdown` editor and format arguments on `documents` and
`removeDocument` are gone. Existing collection data stays in place.
Export any older Markdown documents with the previous SDK before upgrading.
Markdown export and receive-only `pull` remain available.

`cloud.snapshot(name)` returns the Yjs state and generation. This release
uses Browser 0.15.0 and Core 0.9.0.

## 0.7.0

Breaking change. Use local.markdown(name) for existing Markdown data and
select 'markdown' when listing or removing those documents. Replace native
node access with the public editing methods. The internal storage helpers
are no longer exported.

Use local.document(name) for new collaborative collections. Open a handle
to edit row fields and collaborative text. Sync uses the yjs format and
requires a distinct Cloud name from existing Markdown documents.

## 0.6.0

Breaking change. Custom Cloud servers must implement the v1 JSON routes.
Use `changes()` to discover edits and deletions. A read grant can now
pull into a local document. Sending edits still requires an edit grant.
Use `atGeneration` with a fresh replica after a reset.

## 0.5.0

Breaking change. `local.document(name)` returns a reference. Pass it to
`sync` or `pull` directly, or check the Result of `await reference.open()`.
Check synchronous `set` and `delete` Results. Use `await handle.whenSaved()`
for local save confirmation. Scope writable handles with `await using`
or check the Result of `await handle.close()` when releasing them.

Requires exactly `@epicenter/browser@0.12.0`. Existing SQLite files and
document names are unchanged. Read-only remote snapshots still use `using`.

## 0.4.0

Breaking change. Check Wellcrafted Results from document opens, writes,
deletes, commit barriers, inventory and SQLite operations. Local lookups stay
direct. In a transaction, use the supplied driver so SQL errors roll back.
Connections, snapshots and Markdown exports return Results. Use `using` on the successful data value.
A returned `Err` rolls back a SQLite transaction and preserves the error.
Custom exchanges retain their specific error types in `sync` and `pull`.

## 0.3.0

Breaking change. The app chooses the peer for each exchange. `sync` and
`pull` now return Wellcrafted Results. Check `error` before reporting success.
Remove `ConfirmationRequired` handlers. Local documents keep their current
names and edits, with no account checks or approval writes. A different
peer can receive previously merged history. Ask before enabling automatic
sync for a new connection.

## 0.2.0

Open named SQLite documents and exchange directly with an account.
Use `account.snapshot(name)` for isolated reads. The old address-based
script replicas are no longer opened.

## 0.1.0

Open SQLite-backed editors with `local.document()`. Use `connect()` to obtain a remote reference and exchange changes with `sync()` or `pull()`.
