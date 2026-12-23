# @epicenter/core

The runtime a home's `epicenter.ts` imports to define its records, apps,
actions and schedules; the browser client UIs call those actions through;
and the `epicenter` command that serves them over HTTP, CLI and MCP.
Runs on Bun.

TypeScript declarations and JSDoc are the source of truth for API
signatures (`@epicenter/core`, `@epicenter/core/browser`,
`@epicenter/core/records`, `@epicenter/core/markdown`,
`@epicenter/core/profile`). This README covers the runtime contract,
operations and the decisions a contributor should not undo by accident.

## A home

The command walks up to `epicenter.ts`, stopping at a Git root if it finds
one, without loading application code.

```txt
~/Epicenter/
  package.json     Bun dependencies, scripts and exports
  epicenter.ts     the program serve imports once
  data/            Markdown records, exports and attachments
  apps/            code only: each app is a function epicenter.ts calls
  .epicenter/      this computer's working state, private (0700) and Git-ignored
```

```ts
// epicenter.ts
import { defineData, defineEpicenter, field } from '@epicenter/core';
import { writing } from './apps/writing';
import launcherUi from './apps/launcher/ui/index.html';

export const data = defineData(import.meta.dir, {
  notes: {
    description: 'writing note',
    fields: { kind: field.select(['thought', 'quote', 'link']) },
  },
});

export default defineEpicenter({
  actions: { writing: writing(data) },
  apps: { launcher: launcherUi },
  redirects: { '/': '/apps/launcher/' },
  mcp: ['writing.add'],
  schedules: {
    'nightly-check': { cron: '0 4 * * *', action: 'writing.check' },
  },
});
```

### Local state

`.epicenter/` belongs to this computer: built UIs live in
`.epicenter/ui/<app>/` and in-progress writes in `.epicenter/tmp/`.
Serve creates `.epicenter/` as mode `0700` with its own `.gitignore` before
any app runs. Apps that keep live SQLite stores or outboxes there own
their own paths; deleting `.epicenter/` removes them.

## The command and serve

```txt
epicenter                            every app and schedule in this home
epicenter <app>                      what an app can do
epicenter <app> <action> [<input>]   run an action with an optional JSON object
  [--stdin <field>]                  read a string field from stdin (up to 16 MiB)
  [--file <field> <path>]            attach a file, or - for stdin
epicenter serve                      run all apps and schedules on 127.0.0.1:4747
epicenter serve restart              check the program, then replace serve in place
epicenter serve check                validate the program without starting jobs
epicenter build [<app>]              build every app's UI (or one) with Vite
```

- Pass `--port <n>` before a local command to override `4747`.
- Pass `--url <origin>` before a command to call a remote home over HTTPS
  without a local `epicenter.ts` (loopback HTTP allowed for testing; redirects
  refused).
- Serve reads no `.env` (`--no-env-file`). Variables from the shell or
  service manager still arrive in `process.env`.
- `epicenter serve restart` runs `epicenter serve check` in a throwaway
  process first. If it fails, serve keeps running and exits 2. If it passes,
  serve stops its descendants (`SIGTERM`, ~3s, `SIGKILL`) and replaces itself
  in place via `process.execve`.
- `epicenter build` builds each app's imported `index.html` with the home's
  `vite` and `vite.config.ts` into a fresh folder beside `.epicenter/ui/<app>/`
  and swaps atomically on success. Serve reads builds on every request, so
  rebuilds appear without a restart.

### Hosted profiles (invite-only pilot)

```sh
epicenter login --profile study --app zhongwen --access edit
epicenter --profile study zhongwen entries
epicenter logout --profile study
```

Grants live in the OS credential store, scoped to one fixed origin, app and
access level (`read` or `edit`). Scripts can open a profile once via
`openProfile` from `@epicenter/core/profile`.

### Reach it from other devices

Serve listens only on `127.0.0.1`. Expose it only over a private network
such as Tailscale (`tailscale serve --bg 4747`), never publicly.

### HTTP routes

| Route | What it answers |
| --- | --- |
| `GET /` (and custom `redirects`) | `302` to the target declared in `redirects` (404 when unconfigured) |
| `GET /actions/` | every app (`ui: true` when it mounts a page), action, input schema, schedules and `startedAt` |
| `POST /actions/<app>/<action>` | NDJSON: `{"update": ...}` per update, then `{"answer": {data, error}}` |
| `GET /apps/<app>/<file>` | the app's built UI from `.epicenter/ui/<app>/` |
| `GET /files/<path>` | a file in the home with byte-range support, or a folder listing |
| `POST /mcp` | stateless Streamable HTTP MCP, one tool (`<app>_<action>`) per granted address |
| `POST /serve/restart` | `{ "restarting": true }` or `{ "restarting": false, "problem" }` |

### Security model

Serve has no sign-in because it listens on loopback behind the owner's
private proxy. Every request passes three guards first:

1. **No Tailscale Funnel:** any `Tailscale-Funnel-Request` header is refused (403).
2. **Allowed `Host`:** must be `localhost`, `*.localhost`, `*.ts.net`, or an IP literal (stops DNS rebinding).
3. **Same `Origin`:** if present, must match `Host` (stops cross-site requests from other tabs).
4. **Home match:** CLI requests send `X-Epicenter-Home`; a mismatch returns 409.

Every response without its own `Content-Security-Policy` receives
`Content-Security-Policy: sandbox` by default, so any new route is powerless
until it opts in:

- **App UIs (`/apps/<app>/`)** are the only pages trusted to call actions.
  Their CSP locks `script-src` to `<host>/apps/<app>/` (and `frame-ancestors 'self'`,
  `object-src 'none'`, `base-uri 'none'`), and symlinks are resolved via
  `realpath` so nothing outside the build or inside `data/` can be served.
- **Files (`/files/<path>`)** hide dot-prefixed segments (except `.agents`)
  and `node_modules`, both before and after `realpath`. Non-media files run
  under `sandbox allow-scripts` (opaque origin, cannot call actions). Audio
  and video use `script-src 'none'; object-src 'none'` instead of `sandbox`
  because WebKit's native media player breaks under `sandbox`.

### Scheduled actions

`schedules` maps a name to `{ cron, action, input? }`, validated at load.
`epicenter serve` ticks on the host's local clock (`Bun.cron.parse`) and
invokes each due action fire-and-forget, logging outcomes to stderr. Run
serve on one host per home; occurrences missed during a restart are skipped.

## Decisions

Only the rules a future contributor might undo because the code alone does
not say why they exist:

- **One program per home (`epicenter.ts`).** Records belong to the home,
  not to an app, so multiple apps can share a collection and data outlives
  any app. Refused: auto-discovering apps from `apps/` or storing records
  inside app folders.
- **Core ships no built-in UI.** Every owner with a coding agent can wire
  their own launcher and console apps under `apps` and point
  `redirects: { '/': '/apps/<app>/' }` at their home screen. Keeping UIs out
  of `@epicenter/core` keeps the runtime dependency-free and lets launchers
  discover apps from `GET /actions/` (`ui: true`) + `/apps/<app>/manifest.webmanifest`.
- **Apps cannot mount at `/`.** Mounting at `/` would widen `script-src` to
  the whole origin, allowing scripts from `/files/`. Keep UIs under
  `/apps/<app>/` and redirect `/` to the chosen home screen.
- **Plain `Bun.serve({ fetch })` with one exit.** Every response passes
  `guard` → dispatch → `gzipped` → `sandboxed` in one function (`http.ts`),
  so no route can accidentally bypass guards or CSP sandboxing.
- **Streaming gzip uses `Z_SYNC_FLUSH` and leaves `Range` untouched.**
  Flushing per chunk ensures NDJSON progress updates reach callers live over
  cellular; bypassing compression on `Range` keeps Bun's native byte ranges
  exact for audio and video.
- **Uniform 1 MiB JSON body budget.** All JSON action inputs (with or
  without upload fields) share the 1 MiB stream-bounded limit in `upload.ts`.
  Larger payloads belong in `field.blob` / `field.files` multipart uploads.
- **Failed load stays repairable.** If `epicenter.ts` throws at startup,
  serve still listens so `GET /actions/`, `POST /mcp` and
  `POST /serve/restart` remain available to diagnose and recover, while
  `/apps/` and `/files/` return 404 and schedules stay stopped.
- **Explicit MCP allowlist by address.** Omitting `mcp` exposes zero tools.
  Optional uploads are omitted from MCP schemas; required uploads are
  refused. MCP sends no server instructions (agents read action descriptions
  and the home's own `AGENTS.md`).
- **Releases reproduce the exact bytes tested in a home.** `prepack` builds
  `dist/` from source, and `release --publish` refuses to publish unless the
  freshly packed tarball is byte-identical to the one pinned in the home's
  `vendor/` folder.

## Releases

Run from the repository root (substitute `packages/ui` for UI):

1. Bump version and update [CHANGELOG.md](CHANGELOG.md), then run
   `bun run --cwd packages/core release` to produce a verified tarball.
2. Pin the tarball in a home's `vendor/` folder, install, and exercise it.
3. Verify from a clean checkout:
   `bun run --cwd packages/core release --check /path/to/home`.
4. Publish from upstream `main`:
   `bun run --cwd packages/core release --publish /path/to/home`.
