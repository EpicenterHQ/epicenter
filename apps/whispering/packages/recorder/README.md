# @epicenter/recorder

The TypeScript commands and types for Whispering's native recorder plugin,
[`tauri-plugin-epicenter-recorder`](../tauri-plugin-epicenter-recorder/README.md).

The package has one file, `src/native/bindings.gen.ts`, exported as
`@epicenter/recorder/native`. The plugin generates it from its Rust commands
and types. Do not edit it by hand.

## Who imports it

[Whispering’s queries](../../src/lib/queries.ts) list the available inputs.
[Microphone settings](../../src/routes/%28app%29/settings/Microphone.svelte)
open and close the level meter.

```ts
import { commands } from '@epicenter/recorder/native';
```

## Regenerating

Run this in `apps/whispering/packages/tauri-plugin-epicenter-recorder` after
changing a command or a type in the plugin:

```sh
RECORDER_WRITE_BINDINGS=1 cargo test bindings
```

Without `RECORDER_WRITE_BINDINGS`, the same test fails when the file here is
stale.

## Checks

```sh
bun run typecheck
```
