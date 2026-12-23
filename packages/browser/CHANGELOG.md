# @epicenter/browser

## 0.8.0-rc.1

`cloud.document(name)` returns a reference synchronously. Open its existing
device copy with `await local.document(remote)`. Replace editor methods with
`await sync(doc, remote)` or `await pull(doc, remote)`. Both support another
open editor and a custom exchange. Automatic following is internal to Studio.
Deploy the incremental exchange endpoint before updating clients.

## 0.7.4-rc.1

Connected documents expose capacity on demand and support 512 KiB including
history. Oversize syncs preserve local edits and report DocumentTooLarge.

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
