# Scripts

Root `package.json` scripts are a menu of commands. Each entry is one of:

- one call to a tool or workspace: `biome lint`, `bun run --cwd apps/landing dev`;
- one `bun run scripts/<file>.ts`;
- one `infisical run ... -- bun run scripts/<file>.ts`, which counts as a tool
  call so the `:remote` name keeps showing that a command touches production.

Anything with logic, chaining, environment setup, or arguments lives in a file
here. Run everything from the repository root.

## Names

`verb:thing:suffix`.

| Part | Meaning |
| --- | --- |
| `dev:*` | start an app |
| `check:*` | validate the repository and exit non-zero on failure |
| `:desktop` | the native Tauri window of the same app |
| `:remote` | wraps Infisical's `prod` environment; a production admin operation |

`check` builds the published packages before checking their consumers.
`scripts/check.ts` runs the local merge checks in order. GitHub runs the
website build in its own required job and passes `--without-site-build`
to the remaining checks.

## Adding a script

1. Write `scripts/<name>.ts` with a `#!/usr/bin/env bun` line and a one-line
   comment saying what it does. Chain commands with Bun's shell
   (`await $\`bun run thing\``), which stops the script at the first failure.
2. Add one root entry that runs it: `"check:thing": "bun run scripts/check-thing.ts"`.
3. Put a `*.test.ts` beside it if it has logic worth testing. The root `test`
   script picks up `scripts/*.test.ts`.
4. `scripts/tsconfig.json` covers every `.ts` file here, so the root `typecheck`
   checks it.

## Cloudflare

Run `bun run cf:audit:remote` after a domain change. It reads Cloudflare
settings and public DNS. A cached DNS response can outlive a change, so
compare unexpected results with the authoritative nameservers before
editing records. Confirm the intended mail provider before touching SPF.

## Decisions

- **Check DNSSEC at both ends.** A signing key in Cloudflare needs a
  matching DS record in the parent zone and a path back to the root.
  The audit compares Cloudflare's expected DS against a validating
  resolver and looks up the parent separately when the chain is incomplete.
  A single pending status hid the difference between a missing registrar
  record and a top-level domain without a published DS.

- **The merge check builds published packages before checking their consumers.**
  Their exports point at `dist/` in the workspace as well as in a tarball, so
  a fresh checkout needs those files before typechecking or running tests.
  Knip audits the source entry points behind those exports.
  Refused: letting checks depend on build output left by a previous run.
- **Shared dependency pins live only in `workspaces.catalog`.**
  `check:catalog-pins` accepts an exact, caret or tilde semver version, including
  prerelease and build identifiers. Frozen installs keep those ranges locked
  until an intentional update. Refused: named catalogs and a top-level fallback,
  which this repository does not use; a dist-tag blacklist, which misses new
  tags such as `preview` and non-version specs such as `workspace:*`.
- **Check the archive consumers install.** After the package builds,
  `bun run check:pack` packs both without repeating their build scripts.
  The two package release commands retain a fresh candidate in a unique temporary folder. Give the root command a tarball path to check a release candidate or a home's pinned
  copy and compare the printed SHA-256 before publishing. Workspace tests
  alone miss excluded files and unresolved local dependencies.
- **Live website checks run after deployment.** `bun run check:landing`
  exercises both public domains. The local merge check builds the site and
  tests routing without relying on the currently deployed version.
