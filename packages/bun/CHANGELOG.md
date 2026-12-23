# @epicenter/bun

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
