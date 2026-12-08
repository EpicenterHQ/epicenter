# Whispering

The [README](README.md) describes the desktop app, its layout, and its
[engine and desktop decisions](README.md#engine-and-desktop).

- Rust owns the microphone, the dictionary and cleanup (`src-tauri/src/`).
  Svelte only shows their events; don't rebuild their rules in TypeScript.
- Whispering runs no server of its own: no SvelteKit server routes and
  nothing listening on a port. The `whispering` terminal command reaches the
  app through a socket file that `src-tauri/src/outside.rs` answers.
- A toast is only for something a person clicked in the main window. What
  became of a recording is saved in its note (`recordings/<id>.md`), and
  `showResult` in `src/lib/take-result.ts` puts it into words.
