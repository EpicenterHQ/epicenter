# @epicenter/core

The runtime a home's `epicenter.ts` imports to define its records, apps,
actions and schedules; the browser client UIs call those actions through;
and the `epicenter` command that serves them over HTTP, CLI and MCP.
Runs on Bun.

TypeScript declarations and JSDoc are the source of truth for API
signatures (`@epicenter/core`, `@epicenter/core/browser`,
`@epicenter/core/files`, `@epicenter/core/mcp`,
`@epicenter/core/records`, `@epicenter/core/markdown`,
`@epicenter/core/cloud`). This README covers the runtime contract,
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
import { staticFiles } from '@epicenter/core/files';
import { mcpHandler } from '@epicenter/core/mcp';
import { writing } from './apps/writing';
import launcherUi from './apps/launcher/ui/index.html';

export const data = defineData(import.meta.dir, {
  notes: {
    description: 'writing note',
    fields: { kind: field.select(['thought', 'quote', 'link']) },
  },
});

const group = writing(data);
const files = staticFiles(import.meta.dir, {
  prefix: '/files/',
  allowDotfiles: ['.agents'],
  list: true,
});
const mcp = mcpHandler({ writing: { add: group.actions.add } });

export default defineEpicenter({
  origin: 'https://studio.example.com:4747',
  actions: { writing: group },
  apps: { launcher: launcherUi },
  schedules: {
    'nightly-check': { cron: '0 4 * * *', action: 'writing.check' },
  },
  fetch: (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === '/') return Response.redirect('/apps/launcher/', 302);
    if (pathname === '/files' || pathname.startsWith('/files/')) return files(request);
    if (pathname === '/mcp') return mcp(request);
    return undefined;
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

### Cloud grants (invite-only pilot)

```sh
site=https://tasks.bradenwong.com
epicenter login --origin "$site"
# Set ACCOUNT_ID to the account returned by login.
epicenter --account "$ACCOUNT_ID" --origin "$site" --json collections
epicenter logout --account "$ACCOUNT_ID" --origin "$site"
```

Login requests read access for one hour. Add `--access edit` to write.
Choose the exact origin without a path or trailing slash. Grants for different
accounts and sites coexist in the OS credential store. Log out before replacing
an active grant. A fresh approval can replace a revoked grant. Run one login
or logout at a time per account and site.

For a known site, read its synchronized data with the site grant alone.

```ts
import { openGrant } from '@epicenter/core/cloud'

const opened = await openGrant({ account: Bun.argv[2]!, origin: 'https://zhongwen.example' })
if (opened.error) throw Error(opened.error.message)
const grant = opened.data
const result = await grant.document('zhongwen-words')
if (result.error) throw Error(result.error.message)
console.log(result.data.name, result.data.generation)
```

The four typed reads are `collections()`, `records(collection, cursor?)`,
`record(collection, key)` and `document(name)`. They return the same values as
the owner reads below. The verified grant fixes the site, so these methods
take no app ID. Use `call(action, input)` for lower-level operations, including
writes on an edit grant. Open a new handle after signing in again. An existing
handle never picks up a replacement credential.

### Read your Cloud library from a trusted computer

Use this only when one site is too narrow. Approving `owner:read` gives
this computer one hour to read records and document states across **all**
your synchronized applications. It grants no writes or model usage.
No application needs to be installed to inventory its data.

```sh
epicenter login --owner
# Use the account ID printed after approval.
epicenter --account "$ACCOUNT_ID" --owner apps
# Use an app ID from the listing, including its prefix.
epicenter --account "$ACCOUNT_ID" --owner collections "$APP"
epicenter --account "$ACCOUNT_ID" --owner records "$APP" notes
epicenter --account "$ACCOUNT_ID" --owner record "$APP" notes "$KEY"
epicenter --account "$ACCOUNT_ID" --owner document "$APP" notebook
```

For a Result envelope, put `--json` immediately after `--owner`.
The first two reads return metadata. A record page includes the full text.
Pass its non-null `nextCursor` as the final argument for the next page.
A document returns its name, generation, format and base64 Yjs V2 state.

A Bun script can reuse the approved login. Opening the handle reads the
system credential store. Cloud checks the credential on each request.

```ts
import { openOwner } from '@epicenter/core/cloud'

const opened = await openOwner({ account: Bun.argv[2]! })
if (opened.error) throw Error(opened.error.message)
const library = opened.data
const apps = await library.apps()
if (apps.error) throw Error(apps.error.message)
for (const { app } of apps.data) {
  const result = await library.collections(app)
  if (result.error) throw Error(result.error.message)
  console.log(app, result.data)
}
```

The other methods are `records(app, collection, cursor?)`,
`record(app, collection, key)` and `document(app, name)`. Reads are
independent, so a directory walk can observe edits made during the walk.
Unsynced device data is outside Cloud.

Run `epicenter logout --account "$ACCOUNT_ID" --owner` when done. This
revokes the grant and removes its separate credential. If revocation cannot
be confirmed, the token may still work until expiry. There is no refresh or
fallback to site access. On `NeedsConnection`, explicitly sign in again.

### Reach it from other devices

Serve listens only on `127.0.0.1`. Expose it only over a private network
such as Tailscale (`tailscale serve --bg 4747`), never publicly.

### HTTP routes

| Route | What it answers |
| --- | --- |
| `GET /actions/` | every app (`ui: true` when it mounts a page), action, input schema, schedules and `startedAt` |
| `POST /actions/<app>/<action>` | NDJSON: `{"update": ...}` per update, then `{"answer": {data, error}}` |
| `GET /apps/<app>/<file>` | the app's built UI from `.epicenter/ui/<app>/` |
| `*` (optional `fetch`) | standard 1-arg Web Fetch handler in `defineEpicenter({ fetch })` for redirects, `staticFiles()` from `@epicenter/core/files`, `mcpHandler()` from `@epicenter/core/mcp`, or any Fetch router |

Local process control (`epicenter serve restart`) listens on
`.epicenter/serve.sock` (mode `0600`), never over HTTP.

### Security model

Serve has no sign-in because it listens on loopback behind the owner's
private proxy. It is 100% proxy-agnostic; every request passes three guards
first:

1. **Allowed `Host`:** must be `localhost`, `*.localhost`, an IP literal, or the home's declared `origin` (stops DNS rebinding).
2. **Same `Origin`:** if present, must match `Host` (stops cross-site requests from other tabs).
3. **Home match:** CLI requests send `X-Epicenter-Home`; a mismatch returns 409.

Every response without its own `Content-Security-Policy` receives
`Content-Security-Policy: sandbox` by default, so any custom route in
`fetch` is powerless until it opts in:

- **App UIs (`/apps/<app>/`)** are the only pages trusted to call actions.
  Their CSP locks `script-src` to `<host>/apps/<app>/` (and `frame-ancestors 'self'`,
  `object-src 'none'`, `base-uri 'none'`), and symlinks are resolved via
  `realpath` so nothing outside the build or inside `data/` can be served.
- **Sandboxed files (`staticFiles()` from `@epicenter/core/files`)** share
  the same `realpath` containment check, hide dot-prefixed segments (except
  those listed in `allowDotfiles`) and `node_modules`, and serve non-media
  files under `sandbox allow-scripts` (opaque origin, cannot call actions).
  Audio and video use `script-src 'none'; object-src 'none'` instead of
  `sandbox` because WebKit's native media player breaks under `sandbox`.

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
- **Strong invariants built in + 1-arg `fetch` escape hatch.**
  `defineEpicenter` owns `origin`, `actions`, `apps`, and `schedules`.
  Redirects, sandboxed file serving (`@epicenter/core/files`), and MCP
  (`@epicenter/core/mcp`) are opt-in Web Fetch handlers mounted in `fetch`,
  still wrapped in `serve`'s outer guard, compression, and default
  `CSP: sandbox`. Restart lives on `.epicenter/serve.sock` (mode `0600`),
  keeping process control off HTTP.
- **Core ships no built-in UI.** Every owner with a coding agent can wire
  their own launcher and console apps under `apps` and redirect `/` in
  `fetch`. Keeping UIs out of `@epicenter/core` keeps the runtime
  dependency-free and lets launchers discover apps from `GET /actions/`
  (`ui: true`) + `/apps/<app>/manifest.webmanifest`.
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
  serve still listens so `GET /actions/` and `.epicenter/serve.sock`
  (`epicenter serve restart`) remain available to diagnose and recover,
  while `/apps/` and `fetch` return 404 and schedules stay stopped.
- **Opt-in MCP by typed action references (`@epicenter/core/mcp`).**
  Homes that do not mount `mcpHandler` expose no MCP endpoint. Optional
  uploads are omitted from MCP schemas; required uploads are refused. MCP
  sends no server instructions (agents read action descriptions and the
  home's own `AGENTS.md`).
- **Releases reproduce the exact bytes tested in a home.** `prepack` builds
  `dist/` from source, and `release --publish` refuses to publish unless the
  freshly packed tarball is byte-identical to the one pinned in the home's
  `vendor/` folder.

## Releases

Release only the package that changed when its dependencies are already
published. Bump its version and update its changelog. For a Bun-only patch,
run these commands from the repository root, with an app test between them.

1. **Pack** with `bun run --cwd packages/bun release`. Copy the printed
   archive to a disposable home's `vendor/` folder. From that home, run
   `bun add ./vendor/<file>.tgz`. Try a real edit, close the app and reopen
   it to check the saved result.
2. **Publish** from a clean checkout of upstream `main` with
   `bun run --cwd packages/bun release --publish /absolute/path/to/home`.
   This rebuilds the commit, checks the tested archives, installed files and
   lockfile, then publishes to `latest` and verifies npm before tagging.
   Complete any npm approval prompts.

For a rehearsal, replace `--publish` with `--check`. It stops after local
verification. There is no need to run both.

For a coordinated release, omit `--cwd packages/bun` from both commands.
The root command checks the whole batch first, then releases Core, Browser
and Bun in order. Pin Bun's dependencies to the exact Core and Browser
versions being released. In the disposable home, pin all three archives
under `dependencies` as `./vendor/<file>.tgz` and use the same Core and
Browser paths in `overrides` so Bun can resolve unpublished dependencies.
Run `bun install` before testing.

If interrupted, keep the same commit and tested home. If npm accepted an
upload but has not listed it yet, wait for it to appear before rerunning.
The same command skips matching versions already tagged and finishes missing
Git tags without another upload. A checksum mismatch stops the release.
Never reuse a version for different bytes.

## File-backed records

`defineData` binds each collection to an existing `data/<collection>/`
directory. Its schema checks both reads and writes. The key determines
the filename, so `recipes.get('soup')` reads `data/recipes/soup.md`.
Values have exactly two properties, `fields` and `body`.

```ts
const { recipes } = defineData(home, {
  recipes: { description: 'recipe', fields: { title: field.text() } },
})
const opened = await recipes.get('soup')
if (opened.error) throw Error(opened.error.message)
const base = opened.data
const next = base === null
  ? { fields: { title: 'Soup' }, body: 'Simmer gently.' }
  : { ...base, fields: { ...base.fields, title: 'Tomato soup' } }
const result = await recipes.write('soup', { base, next })
if (result.error?.name === 'Conflict') {
  review({ base, next, current: result.error.current })
} else if (result.error) throw Error(result.error.message)
```

`entries()` returns a Result with all `[key, markdown]` pairs.
Use the original structured value for updates and deletion. Only null means
absent. To delete, pass `next: null`. The same [Records API](../browser/README.md#typed-markdown-records)
works in Browser and Bun. The HTTP wire format remains exact strings.

When upgrading, move flat field access to `value.fields`, keep the key
separate and replace create, patch, edit and delete with conditional writes.
The previous source view is internal. Use plain text for a body without
fields. The serializer adds empty fences when necessary to disambiguate a body.
Changed values use canonical frontmatter. Spread existing fields to retain
undeclared JSON properties. Invalid records fail reads and listings.

Use distinct portable filenames. Symlinks, aliases, invalid text and missing
folders fail closed. The source limit is 256 KiB. The final comparison and
atomic replacement run in one server turn. Other processes need coordination
by the host. Registration exposes no HTTP endpoint.

For individually mapped files, `fileRecords` from `@epicenter/core/files`
returns the same structured API. Pass a trusted map of keys to paths and a
host-provided exclusive lock shared by all writers, held until the callback
settles. External editors ignoring the lock can race a save.

## Cloud over HTTP

Generate types from the [OpenAPI contract](https://auth.epicenter.so/openapi.json).

```sh
bunx openapi-typescript https://auth.epicenter.so/openapi.json -o cloud.d.ts
```

Send the grant as a bearer token. Use records for independent values.
A write includes the previous string as `base` (null for creation) and
the replacement as `next`. A 409 lets you reconcile a concurrent edit.
Document sync carries base64 Yjs data. Generated HTTP clients handle the
JSON envelope. Merging changes still requires a compatible Yjs implementation.
