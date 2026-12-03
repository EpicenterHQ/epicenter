# Whispering

Whispering runs as a desktop app and in a browser tab from one page. These
rules keep that one page from asking where it runs. The
[README](README.md) explains the layout and the reasons.

- Only `src/lib/platform/` imports `@tauri-apps/*`, and only
  `src/lib/platform/index.ts` chooses between desktop and browser.
- A capability that differs is a folder under `platform/`: a contract file
  with the type, plus `native.ts` and `browser.ts` that implement it.
- `src/lib/data/` holds the rules about stored files. It reads and writes
  through `files` from `platform` and keeps nothing in memory.
- `src/lib/queries.ts` is the only cache. Screens read through its queries
  and write through its mutations; every write refreshes every query.
- `src/lib/dictation.svelte.ts` is the one place the record, save,
  transcribe, clean up and deliver sequence is written; `src/lib/cleanup.ts`
  holds its pure rules. What each global shortcut does is the shortcut map
  in `(app)/+layout.svelte`.
- `src/lib/actions.ts` puts each action in one of two records. A window
  action takes no input; screens, the pill, the shortcuts and the palette
  run it by name through `perform` from `getActions()` (`src/lib/run.ts`),
  never by calling dictation. An outside action takes input, and only the
  `whispering` command runs it. Hold-to-talk is the one exception: the
  layout hands its key down and up to `dictation.hold`.
- Screens read dictation through `getDictation()` (`DictationView` in
  `src/lib/dictation-view.ts`); only `(app)/+layout.svelte` imports
  `dictation.svelte.ts`.
- The `whispering` command reaches actions only through `call` in
  `src/lib/run.ts`, over the socket file in `src-tauri/src/outside.rs`. Rust
  reads no line it moves, nothing listens on a port, and the answer to an
  outside call is never toasted.
- `dictation.svelte.ts` tells a person nothing: it answers Results and
  sends notices through `onNotice`, and `(app)/+layout.svelte` makes every
  toast.
