# CI/CD Workflows

All workflows live flat in `.github/workflows/` (GitHub Actions requirement). We use **period-delimited prefixes** so they group naturally when sorted alphabetically. Periods are structural delimiters (category from name); hyphens are word separators within a segment.

## Naming Convention

| Prefix | Purpose | Scope |
|---|---|---|
| `deploy.{target}` | Web app deployment | Deployed web targets |
| `ci.{name}` | Code quality checks | Whole repo |

The landing Worker uses the `build.command` in `apps/landing/wrangler.jsonc` for deployments and previews. That Worker serves the [public homepage at `epicenter.so`](../../apps/landing/README.md). Repo-wide lint, typecheck, and unrelated package builds belong to CI.

## Workflows

### Package releases

No workflow builds or publishes `@epicenter/core`. It holds the library and
the `epicenter` command, and is the one package an Epicenter depends on. The
owner publishes it by hand; [its release rules](../../packages/core/README.md#releases)
say how.

### Web Deployment (Cloudflare Workers)

| File | Trigger | What it does |
|---|---|---|
| `deploy.cloudflare.yml` | Push to `main`, manual | Deploys Landing to Cloudflare Workers. `wrangler deploy` runs its `build.command` first, so a deploy can never ship stale assets. Posts Discord notification. |
| `deploy.cloudflare-preview.yml` | Pull requests touching `apps/landing/**`, `packages/**`, or the workflow | Uploads the landing preview via `wrangler versions upload --preview-alias`. Posts PR comment with its preview URL. No cleanup needed (aliases auto-expire at 1000). |

### CI

`ci.format.yml` is the merge gate, and `bun run check` is that same gate on your
machine. Every step in it is a root script, so a check is added or removed in
`scripts/check.ts` and nowhere else. Do not re-list the steps here or in the workflow.

The Rust tests are the gate's second job, `rust`: `bun run test:rust`, which
is `cargo test` over the workspace (Whispering and its two plugins). They are
not in `bun run check`, because they need a Rust toolchain and a long first
compile; run them by name after changing Rust. The job installs Tauri's Linux
libraries and the Vulkan headers transcribe-cpp builds against, and caches
cargo's registry and `target/`.

The one other exception is the commit message step, which runs on pull requests
only. The job checks out a single merge commit, so the step reads the pull
request's commit messages from the GitHub API and refuses AI or tool
attribution. No root script can see those messages, so `bun run check` does
not run it.

| File | Trigger | What it does |
|---|---|---|
| `ci.format.yml` | Push to `main`, pull requests | The merge gate, in two jobs: `bun run check` (lint, typecheck, test, and the structural checks) and `bun run test:rust` (the Rust tests). Cancels older runs for the same branch or PR. |
| `ci.autofix.yml` | Push to `main`, pull requests | Runs `bun run format` and commits fixes back via autofix-ci. This is why the gate does not check formatting. Cancels older runs for the same branch or PR. |

Formatting stays off the gate because autofix owns it. Anything needing a
secret or a network endpoint other than GitHub's own API gets its own workflow
on its own trigger.

## Secrets Reference

| Secret | Used by | Description |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | `deploy.cloudflare` | Production Cloudflare API token. Named `github-actions-cloudflare-deploy` in the CF dashboard (Account API Tokens). Uses the "Edit Cloudflare Workers" template (`deploy` needs zone Workers Routes for custom domains, which previews do not). |
| `CLOUDFLARE_PREVIEW_API_TOKEN` | `deploy.cloudflare-preview` | Least-privilege Cloudflare API token for PR previews. Custom token, **Account › Workers Scripts › Edit** only (covers Static Assets; no zone/routes/KV/R2/D1), scoped to the one account. Separate from the prod token so a leak from the PR-triggered preview path cannot reach production. |
| `CLOUDFLARE_ACCOUNT_ID` | `deploy.cloudflare`, `deploy.cloudflare-preview` | Cloudflare account ID |
| `DISCORD_WEBHOOK_URL` | `deploy.cloudflare` | Discord webhook for deployment notifications (optional) |

## Rollback

For the landing Worker, revert the commit on `main` or run `bunx wrangler rollback --name landing` for an immediate rollback. That Worker also serves the public homepage.

## Decisions

- **The PR preview uploads landing directly.** It is the only deployed web app,
  so the workflow has no app list or loop. A build or upload failure still
  becomes a row in the PR comment. Same-repository gating and the dedicated
  preview token keep the existing credential boundary. Refused: a multi-app
  loop for one upload.
