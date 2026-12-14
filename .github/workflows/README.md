# Integration and releases

A pull request answers whether a change can join `main`. Each product decides
when a customer should receive it.

| Product | What ships | How it leaves the repository |
| --- | --- | --- |
| [Website](../../apps/landing/README.md) | One Worker for both domains | Automatically on a change to its inputs on main |
| [Core](../../packages/core/README.md#releases) and [UI](../../packages/ui/README.md#releases) | Individual npm tarballs | Publish the exact file a home ran, then tag `@epicenter/<package>@<version>` |
| [Whispering](../../apps/whispering/README.md) | Native installers | Rehearse a reviewed main commit, then request a signed draft |

## Merging

Main requires `quality`, `rust` and `website` on an up-to-date PR. Run
`bun run check` locally plus `bun run test:rust` after native changes.
`ci.format.yml` checks PR commit messages and runs the local commands
except for the site build. `deploy.cloudflare.yml` owns that required job.
`ci.autofix.yml` applies formatting.

## Website

`deploy.cloudflare.yml` owns the input paths shared by previews and production.
Same-repository PRs upload a version to `landing-preview` without custom domains.
An upload failure fails the preview job. Forks build in `website` without uploading.
The production job deploys from main, including on manual dispatch, then runs
`bun run check:landing`. A failed smoke test can mean that the new site is live.

Use `bunx --no-install wrangler deployments list --name landing` to identify
the last good version. Run `bunx --no-install wrangler rollback <version-id> --name landing`
to restore both domains together. Check both again, then revert or fix the source.

Keep `CLOUDFLARE_ACCOUNT_ID` available to both jobs. Give the preview token
(`CLOUDFLARE_PREVIEW_API_TOKEN`) Editor access only to `landing-preview`.
Keep `CLOUDFLARE_API_TOKEN` in the main-only production environment with
access to `landing` and its two zones. Verify the resource scopes in Cloudflare
and remove repository copies after migration. A separate Worker alone cannot
constrain an account-wide credential. `DISCORD_WEBHOOK_URL` is optional.

## Whispering

Dispatch `release.whispering.yml` on main to rehearse all three platforms.
Select `draft` only for a signed candidate. The [release commands](../../apps/whispering/README.md#releases)
own versioning, packaging and verification. The workflow supplies machines
and credentials. No job publishes or updates installed clients.

## Decisions

- **The required Rust job succeeds cheaply on unrelated changes.** It compares
  the test merge with its first parent or the push with its previous tip.
  Missing history runs the tests. Filtering the whole workflow could leave a
  required check pending.
- **Build the site once per affected revision.** The required job tests routing,
  builds Astro and dry-runs both Wrangler targets. A separate job receives
  the static files from that run and the appropriate credential. This keeps
  preview outages out of the merge gate and the compiler away from tokens.
- **Each installable program owns its tags.** A second program can release
  independently. Keep its signing, update and rollback decisions local until
  two programs actually need the same procedure. Repository-wide version tags
  would leave downloaders guessing which program changed.
