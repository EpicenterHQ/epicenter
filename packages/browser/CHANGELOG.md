# @epicenter/browser

## 0.7.0

Use document.get, entries, set and delete for Markdown values. For live text
edits use document.node(key) and await document.committed(). The package
no longer exports Yjs. Use records.write(key, { base, next }) for online
files. Sync and refresh reject on failure. Open SQLite in a dedicated worker.
