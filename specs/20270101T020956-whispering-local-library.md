# Whispering: a local recording library

Status: In Progress

Dictate without an account. Find, replay, correct, export and delete takes on
the device that made them. Connecting a preference source must never enroll
History in sync. Preserve native shortcut, command, clipboard and unsaved
result behavior even with the main window closed.

## Data and ownership

- One flat `recordings/<time-id>.webm` per native take. Capture owns the
  existing UTC millisecond ID and random suffix. Never rename on correction.
  Reject unsupported browser capture formats rather than relabel bytes.
- `whispering.sqlite` owns text. `apps/whispering/library.sql` defines one
  recordings table and a history view for read-only inspection. ISO UTC time
  (unknown for unparseable legacy IDs), duration in milliseconds, current
  and original text. Retain status, problem and reason for existing delivery
  and recovery behavior. The view derives a relative path, not proof audio
  exists. No redundant Markdown writes, search database or default upload.
- Rust owns native completion and SQLite. The Tauri command/query boundary
  and the browser factory return recording operations, not SQL connections.
  Do not force a shared driver or a second writer in the webview. Browser:
  Turso WASM and origin-private files. Verify the shared SQL against both
  engines, including repeat opens, before treating it as portable.
- Local dictionary.txt and cleanup.md are distinct from shared documents.
  Combine vocabulary with local precedence; a personal cleanup prompt
  replaces a shared prompt. Keep existing shared sources. Defer new
  authentication and collaborative sync; IndexedDB replicas are per origin,
  and native workers cannot just read them.

## Delivery gates

- [x] Reconcile guided setup, recovery and shared preferences with current UI.
- [x] Import legacy notes transactionally using disposable fixtures. Check
  timestamps, corrections, failure details and audio-only takes. Never erase
  source notes as a migration step. Reopening must not restore deleted rows.
  Document legacy copies and deletion semantics before rollout.
- [x] In native worker and SQLite tests, prove native stop, retry without another paste, interrupted capture,
  retention, deletion and read-only SQL inspection. No user library in tests.
- [x] Browser (Chromium, synthetic microphone): record WebM, persist, reload, find, play, edit, download and
  delete on a disposable origin. Explain persistence and explicit remote
  transcription. Verify dev and built asset isolation and worker loading.
- [x] Verify closed database + matching audio restore in another directory,
  read-only inspection, failed import rollback and repeated startup.
- [ ] Validate upgrade on a disposable copy of a real older installation.
  Older builds cannot read SQLite-only updates. Do not run both versions
  on one library. Test interruption between native unlink and SQL commit:
  today's transaction keeps the row for retry but cannot restore a file.
- [x] Correct a transcript without re-running transcription or delivery.
- [x] Run Home, History and Settings through the same Svelte routes. Exercise
  desktop command fixtures and browser capture at wide and phone widths.
  Confirm that configuring a server alone never sends a recording.
- [ ] Finish shared-first settings, browser support
  matrix and feature differences. Gate release on end-to-end desktop exercise.
  No publishing or personal library conversion in this worktree.
