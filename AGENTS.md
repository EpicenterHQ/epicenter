# Epicenter

Epicenter runs personal apps on a computer their owner controls. An Epicenter
is that person's private Git repository, where each app keeps its code and
records together. The CLI runs app actions, and `epicenter serve` makes them
available to the owner's devices and agents. The folder sync product and its old
hosted API are retired.

This repository is not an Epicenter. It holds what one is built from:
`packages/core` (the library and the `epicenter` command) and `packages/ui`.
Independent sites can use `packages/browser` for local storage and optional
Epicenter account access.
The programs under `apps/`, such as Whispering, work without an Epicenter.

Everything is AGPL-3.0-or-later; do not add another license. The public
packages are listed in `scripts/check-pack.ts` and follow
[these release rules](packages/core/README.md#releases).

## Working in the repo

Use `bun` for everything, and `bun x` to execute a package.

Other sessions share this checkout, its index and its stash. Commit only your
own files, with `git commit -- <paths>`, and set work aside on a branch.
Give instruction and skill changes their own commits, so they can be
cherry-picked onto local `main`.

A script whose name ends in `:remote` runs with production secrets.

## What's already decided

Check a change to apps, the CLI or storage against
[the vision](docs/vision.md), which says what Epicenter promises and what it
gives up. Grep [the history](docs/history.md) before proposing a data store,
sync, sign-in, a hosted service or a new dependency. It logs what was tried
and turned down, and why. Propose a new history entry and let the owner
accept it.
