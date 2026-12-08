# Whispering

The [README](README.md) describes the desktop app, its layout, and its
[engine and desktop decisions](README.md#engine-and-desktop).

- `src/lib/queries.ts` is the only cache. Screens read through its queries
  and write through its mutations; every write refreshes every query.
- Rust holds the microphone (`src-tauri/src/microphone.rs`): its state,
  what each press and global shortcut does, and handing a stopped
  recording to the worker (`worker.rs`), which transcribes, cleans up and
  delivers. `src/lib/dictation.svelte.ts` only repeats the `microphone`
  and `outcome` events, for the main window and the pill alike. The
  dictionary's and cleanup's rules are Rust's alone
  (`src-tauri/src/dictionary.rs` and `cleanup.rs`).
- Use `getDictation()` for screen state and window actions. See
  [Screens](README.md#screens) for the view contract.
- Rust answers the `whispering` command itself, over the socket file in
  `src-tauri/src/outside.rs`: no window is asked. Nothing listens on a
  port, and the answer to an outside call is never toasted.
- `dictation.svelte.ts` tells a person nothing. What
  became of each recording is a `Recording` in its note. Rust
  (`src-tauri/src/recordings.rs`) defines that type and is the only reader
  and writer of a note. `showResult` in
  `src/lib/take-result.ts` is the only place a result is put into words;
  the pill and the recordings draw from it. Nothing about a take is a
  toast: a toast is for what a person clicked in the main window.
- Whispering is a static build rendered in Tauri's webview, so it has no
  server: don't add `+page.server.ts`, `+server.ts`, form actions or server
  hooks.
