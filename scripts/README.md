# Scripts

Root `package.json` scripts are a menu. Each entry makes one call: to a tool
(`biome lint`), to a workspace (`bun run --cwd apps/landing dev`), or to a
file here (`bun run scripts/check.ts`). Anything with logic, chaining or
arguments is a file here, run from the repository root.

Names read `verb:thing:suffix`. `dev:*` starts an app. Every `check:*` is a
step of `bun run check`, the merge gate. `:desktop` is an app's native Tauri
window. `:remote` wraps the call in Infisical's `prod` environment, so the
name shows that the command touches production.

A new script is a `scripts/<name>.ts` file that opens with a comment saying
what it does, plus one root entry that runs it. A `*.test.ts` beside it runs
under the root `test`, and the root `typecheck` covers every `.ts` file here.
To make a check part of the merge gate, add it to the list in `check.ts`.

## Decisions

- **Check DNSSEC at both ends.** A signing key in Cloudflare needs a
  matching DS record in the parent zone and a path back to the root.
  The audit compares Cloudflare's expected DS against a validating
  resolver and looks up the parent separately when the chain is incomplete.
  A single pending status hid the difference between a missing registrar
  record and a top-level domain without a published DS.
- **Shared dependency pins live only in `workspaces.catalog`.**
  `check:catalog-pins` accepts an exact, caret or tilde semver version, including
  prerelease and build identifiers. Frozen installs keep those ranges locked
  until an intentional update. Refused: named catalogs and a top-level fallback,
  which this repository does not use; a dist-tag blacklist, which misses new
  tags such as `preview` and non-version specs such as `workspace:*`.
