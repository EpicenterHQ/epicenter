#!/usr/bin/env bun
/**
 * The local merge gate, and the one step CI's `quality` job runs. To add or
 * remove a check, edit this list.
 *
 * One check is not here: `bun run test:rust`, the Rust tests of Whispering
 * and its plugins. It needs a Rust toolchain and minutes of compiling in a
 * fresh checkout, so CI runs it as its own job when native inputs change and you
 * run it by name after changing Rust.
 */
import { $ } from 'bun';

// Errors fail the gate; warnings do not. GitHub Actions gets annotations.
const reporter = process.env.GITHUB_ACTIONS ? ['--reporter=github'] : [];
// Consumers resolve published packages through their built exports.
await $`bun run --filter './packages/*' build`;
await $`bun run check:pack`;
// GitHub checks the website in its own required job so it can ship that build.
if (!process.argv.includes('--without-site-build'))
	await $`bun run --cwd apps/landing check:build`;
await $`bun x biome lint --diagnostic-level=error ${reporter}`;
await $`bun run typecheck`;
await $`bun run test`;
// Unused files, exports and dependencies, per knip.jsonc.
await $`bun x knip --no-progress`;
await $`bun run check:doc-paths`;
await $`bun run check:catalog-pins`;
await $`bun run check:boot-purity`;
