#!/usr/bin/env bun
/** Typechecks every workspace, then the scripts folder itself. */
import { $ } from 'bun';

await $`bun run --filter '*' typecheck`;
await $`bun check --no-script -p scripts/tsconfig.json`;
