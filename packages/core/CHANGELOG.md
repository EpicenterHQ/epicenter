# Changelog

## 0.22.0 (2027-01-02)

**Breaking:** Rename `ui` to `apps` in `defineEpicenter` and in clients reading `GET /actions/`. Keep the same URL keys and action namespaces. The folder name is up to you. Upgrade the CLI and server together.

## 0.21.0 (2027-01-01)

Import `@epicenter/core/http` to access a document, record collection or read-only file tree at a known URL. Import `@epicenter/core/serve` for the corresponding Fetch handlers. Hosts choose routes and authorize requests. A Space can now supply a single document endpoint for synchronization without changing the scope of the underlying grant.

## 0.20.0 (2027-01-01)

`epicenter build` now uses a screen's own `vite.config.*` when present. Set the public base in that config and point static adapters at `process.env.EPICENTER_SCREEN_OUTPUT`. Screens without a local config still use the home's plugins and relative URLs. Independent projects build in parallel; set `EPICENTER_BUILD_JOBS=1` to run them sequentially. Failed builds keep the last working screen.

## 0.19.0 (2027-01-01)

Breaking: import `query` and `mutation` from `wellcrafted/query`, not `@epicenter/core/browser`. `connect` still returns keyed actions. Core no longer requires TanStack Query as a peer.

Use the same argument for observing and preloading: `query(tasks.list)` and `query(tasks.list, {})` now have distinct keys. Keep `{}` for existing persisted keys. Send uploads through a mutation or a direct call; JSON cache keys cannot distinguish different files.

## 0.18.0 (2027-01-01)

Breaking: register plain action namespaces with `actions: { notes }`. Remove the namespace's `{ description, actions }` wrapper and each action's `readOnly` hint. Use `home.actions.notes.list` and `listing.actions.notes.list` instead of `home.registrations` and `listing.apps`. Upgrade the CLI and discovery consumers together. Action URLs and UI mounts are unchanged.

Omit `input` for actions without fields. Replace `run(input, update, signal)` with `run(input, { update, signal })`. Return JSON data for success or an explicit Result. Direct calls now resolve to a Result even when a handler throws: check `error.name` for `Threw` rather than catching a rejection. See [returning data and reporting failures](README.md#returning-data-and-reporting-failures).

## 0.17.0 (2027-01-01)

Breaking: replace `apps: { pi: page }` with `ui: { '/pi': page }`. Mount paths are independent of action groups. Use `'/apps/pi'` to keep an existing address, or `'/'` for a home screen. Rebuild with `epicenter build` or select a path with `epicenter build /pi`. Discover mounts in the top-level `ui` array from `GET /actions/` instead of checking each group's `ui` flag.

## 0.16.0 (2027-01-01)

Breaking: remove `/sqlite`, `/database` and SQL adapter exports. Applications import their own database libraries.

## 0.15.0 (2027-01-01)

Use `keepSynced` for continuous document exchange. Compose storage directly: remove `data` from `defineEpicenter`, not from your apps. Cloud space handles support explicit binary transfers with a compatible issuer and fresh permission.

## 0.14.0 (2026-12-31)

**Breaking runtime layout.** Serve now uses `.epicenter/run/` for its socket and lock. Rebuild UI assets into `.epicenter/build/` before switching. Stop the previous server before starting a new one: the two locks cannot exclude each other.

Document readers can declare typed collections, validate snapshots independently and subscribe by key. Sync operations accept action groups, exchanges and authorized spaces.

## 0.13.0 (2026-12-30)

**Breaking changes.**

Configure the registered client once with `const client = cloud(registration)`.
Use `client.connect()` for a space and Intelligence together. Use
`client.space()` or `client.model()` when only one permission is needed.

Browser and Bun share the same document, synchronization and OAuth engines.
The file adapter supports Markdown directories and optional validated fields.
This generation uses new storage and independently revocable access to data and
Intelligence. There is no automatic conversion of earlier stores or grants.

## 0.12.2-rc.1 (unpublished)

Pin Wellcrafted to 0.52.0 for consistent public result types.

Each version of `@epicenter/core` on npm, newest first. A version that makes
an Epicenter change something to keep working raises the middle number; those
changes are listed first, under **Changes you must make**. Each version is
tagged `@epicenter/core@<version>` at the commit it was packed from.

## 0.12.1

Read a single site's collections, records and documents with `openGrant`.
Use `epicenter login --owner` and `openOwner` for temporary read-only access
across apps. A new approval can replace a revoked login. Existing handles
keep their original credential.

## 0.12.0 (2026-12-24)

**Changes you must make**

Handle `NeedsConnection` when a Cloud credential is missing, expired or
revoked. Sign in again explicitly. Reserve `AccessDenied` for operations
outside the grant. Exhaustive record error handlers must cover both cases.

## 0.11.0 (2026-12-24)

**Changes you must make**

Update the CLI and Cloud together before starting a new device login.
The CLI now verifies one site grant from the approved grants array.
Existing credentials keep their original permissions and expiry.

## 0.10.1 (2026-12-24)

Support Cloud document removal for verified Bun edit grants. Read grants cannot send a deletion request.

## 0.10.0 (2026-12-24)

**Changes you must make**

- Migrate registered Markdown collections to `get(key)`, `entries()` and
  `write(key, { base, next })`. Values contain `fields` and `body`.
  Keep the key separately. Replace flat `DataRecord` and `Handle` imports.
- Create each collection directory before use. A missing directory is a
  storage failure. A missing key in an existing directory returns null.
- Handle an invalid listing as a failed Result. Successful entries are
  `[key, value]` pairs. Use `error.message` for invalid records.
- `RecordCollection` now describes structured Markdown. Exact source
  comparisons stay inside the storage adapter. Keep the full original
  value as the base and review conflicts before retrying.

Core validates registered fields on reads and writes. Existing Markdown
files stay in place. Back up hand-edited files before upgrading, as writes
serialize Markdown in canonical form.

## 0.9.0 (2026-12-23)

Cloud requests support the Yjs document format and dot-prefixed record
keys. Keys must fit in 240 UTF-8 bytes and exclude control characters,
unpaired surrogates, path separators and the special names . and ..

## 0.8.0 (2026-12-23)

**Changes you must make**

- Custom Cloud servers must support JSON device authorization, token and
  revocation requests, grant inspection and the v1 data routes. Local serve
  actions are unchanged.

## 0.7.0 (2026-12-22)

**Changes you must make**

- Log out of old profiles with the old CLI. Sign in again with
  `epicenter login --origin <site>` and select the returned account with
  `--account <id> --origin <site>`. The issuer is now `https://auth.epicenter.so`.
- Replace `openProfile` with `openGrant({ account, origin })` from
  `@epicenter/core/cloud`. A grant selects one account and one site.

## 0.6.0 (2026-12-22)

**Changes you must make**

- `defineEpicenter` replaces `redirects` and `mcp` with a single optional
  Web `fetch(request)` escape hatch that runs inside `serve`'s
  fail-closed host/origin guard, gzip, and default `CSP: sandbox`.
  - Replace `redirects: { '/': '/apps/launcher/' }` with
    `if (new URL(request.url).pathname === '/') return Response.redirect('/apps/launcher/', 302);`
    in `fetch`.
  - Replace `mcp: ['app.action']` with `mcpHandler` from `@epicenter/core/mcp`
    mounted in `fetch` (for example `if (new URL(request.url).pathname === '/mcp') return mcp(request);`).
  - `/files/` is no longer mounted by default. Mount `staticFiles` from
    `@epicenter/core/files` in `fetch` if your home serves repo files over HTTP.
- `serve` is now 100% proxy-agnostic (hardcoded `*.ts.net` and
  `tailscale-funnel-request` checks are removed). Pass `origin` (for example
  `origin: 'https://studio.example.com:4747'`) in `defineEpicenter` to allow
  remote access through a reverse proxy; omitting `origin` allows loopback
  and IP literals only.
- `POST /serve/restart` has been removed from HTTP. `epicenter serve restart`
  now talks over the local-only Unix domain socket `.epicenter/serve.sock`
  (mode `0600`).

**Added**

- `@epicenter/core/files` exports `staticFiles(root, { prefix, allowDotfiles, list })`,
  sharing the same safe `realpath` containment helper as `/apps/<app>/` under
  a sandboxed CSP.
- `@epicenter/core/mcp` exports `mcpHandler(groups)` as a composable Web Fetch
  handler over typed action references.
- `defineEpicenter` accepts `origin` and `fetch`.

## 0.5.0 (2026-12-22)

**Changes you must make**

- `@epicenter/core` is now a pure runtime with no built-in `/apps/home.ui/`
  console or `/apps/` HTML launcher. Add your own launcher or console app in
  `epicenter.ts` and point `redirects: { '/': '/apps/<app>/' }` at your home
  screen.
- Point MCP clients at `POST /mcp`. The `POST /` alias has been removed.
- Non-upload JSON action bodies now enforce the same 1 MiB request limit as
  upload actions. Pass larger payloads through a file upload field.

- Replace the entry function, `Runtime` and `mount` with a default export
  of `defineEpicenter({ actions, apps, data, mcp, schedules })`. Only
  `actions` is required. Move action groups to `actions` and imported HTML
  pages to `apps`, using the same key to pair them. Read the assembled
  entries from `home.registrations`. Unknown options fail at load.
- Review the old MCP tool list. Grant each tool by address in the home,
  for example `mcp: ['tasks.list']`. Omitting the list exposes no tools.
  Remove action and field `mcp` flags. If a field must stay private, grant
  a narrower action. Optional uploads are omitted and required uploads
  prevent a grant. Compare `tools/list` before and after upgrading.
- Import `Type` from `typebox`. Replace `field.text({ optional: true })`
  with `Type.Optional(field.text())`. Use `minimum` and
  `maximum` for numbers and `minItems` and `maxItems` for lists and files.
  Send file bytes as multipart over HTTP. JSON base64 uploads are rejected.
- Import `query` and `mutation` from `@epicenter/core/browser`. Replace
  `action.query(input)` with `query(action, input)` and `action.mutation`
  with `mutation(action)`. Direct calls still work.
- `@epicenter/core` now depends on `wellcrafted` 0.48, where `keyed`,
  `query` and `mutation` replace `resultQueries` and `resultMutations`. A
  page that calls those two replaces them: key the functions once with
  `keyed(['notes'], { read, change })`, then use `query(notes.read, input)`
  and `mutation(notes.change)`.
- Plain `epicenter serve` runs **every declared schedule**. Stop extra
  servers before upgrading. Remove `--host`, `readInstallation`,
  `Installation` and the `installation` option. Package markers and
  `.epicenter/installation.json` no longer control jobs. Review
  `inactiveSchedules` before moving any into `schedules`. Name the action
  by address and verify each next run after starting serve.
- If you tried the unreleased `view`, `views()`, `View` or `ViewInput`,
  use an app or HTML preview instead. The retired `?view=` parameter is no
  longer handled specially.
- A `Misfit` no longer carries `record`. Read the file at its `path`, or
  `patch` the field a problem names.
- serve's line for each action call holds the whole error under `error`,
  where it held the name under `error` and the text under `message`. Update
  anything that parses that line, and keep private data off your errors.

**Added**

A program that fails to load keeps diagnostics and restart available while
refusing file and UI requests.

`@epicenter/core/records` adds a structured `Collection` with `get`,
`entries` and `write`, a `collection(store)` adapter over the exact-text
`RecordCollection` contract and an optional `reconcile` helper for
independent edits. `@epicenter/core/markdown` adds `isMarkdown` to check
a value before writing it.

`@epicenter/core/markdown` exports `read`, `stringify` and `change` for
working with Markdown strings in a browser or under Bun. Existing
`readMarkdown` imports keep working.

`defineEpicenter` accepts `redirects` (such as `{ '/': '/apps/launcher/' }`)
to route `/` and custom shortcuts to a mounted app. `GET /actions/` marks
apps that mount a UI with `ui: true` so custom launchers can discover them.

MCP clients post to `POST /mcp`.

Use `--stdin <field>` to supply one string field from standard input.
The CLI rejects blank or invalid UTF-8 before calling the action.

Put `--url <origin>` before a command to list apps, inspect actions or
call a running home from another computer without a local `epicenter.ts`.

## 0.4.0 (2026-12-13)

**Changes you must make**

- An app's `ui` is its page, imported, not the path of a built folder:
  `import page from './ui/index.html'`, then `ui: page`. The page is named
  `index.html`, and its folder may not be the home or in or around `data/`.
- Run `epicenter build` to make each app's UI, and again after changing one.
  Serve answers `/apps/<app>/` from `.epicenter/ui/<app>/`, which the command
  writes; a home's own build script and `ui/dist/` folders are no longer used.
- Add `vite` to the home's `package.json`, and list any Vite plugins, such as
  Svelte's or Tailwind's, in a root `vite.config.ts`.
- An app may not be named `build`, which is now the command's own word.
- Query keys reject `Blob` and `File` lists; use a direct call or mutation for
  actions that upload binary inputs.

**Added**

- A plain Bun project with `epicenter.ts` works without a package marker.
  Use `--port` before a command to override the local port. Discovery
  stops at the nearest Git root.
- On new projects without a `package.json` `epicenter` marker, `serve` leaves
  schedules off unless started with `serve --host`. A function exported from
  `epicenter.ts` receives `{ hosting }`. Check and build support `--host`, and
  restart keeps the exact launch mode. Existing projects with a `package.json`
  `epicenter` marker keep their legacy default of schedules on unless changed.
- Pass `installation: readInstallation(import.meta.dir)` to `defineEpicenter`
  to validate schedules everywhere and run them only where the local
  `.epicenter/installation.json` enables `runSharedJobs`.
- Binary action inputs: `field.blob({ maxBytes })` and
  `field.files({ maxItems, maxBytes })`, accepted through multipart HTTP
  uploads, JSON base64 calls, and CLI `--file <field> <path|->` (with bounded
  stdin). Binary inputs are omitted from MCP.
- Caller cancellation: `run(input, update, signal)` receives an `AbortSignal`
  that aborts when the caller disconnects or cancels, and custom browser reads
  accept `{ signal }` without changing mutation variables.
- `epicenter build [<app>]` builds every app's page, or one app's, with the
  home's Vite and its `vite.config.ts`, into `.epicenter/ui/<app>/`. A page
  that does not build keeps its last build; the command prints Vite's error
  and exits 1.
- An app that names a page with no build yet answers 404 with the command that
  builds it, and the launcher lists it by name.
- `Write an app` section in the package README so coding agents have the field,
  handle, error, and verification rules inside `node_modules/@epicenter/core`.

**Fixed**

- Adding a body to a file ending in `---` without a final newline now keeps
  the whole body, including any leading newline.
- `readMarkdown` and record handles keep a field named `__proto__`.
- `epicenter serve restart` runs the library the home has installed now, its
  `node_modules/.bin/epicenter`. It used to run the version serve first
  started with, and checked a new program against that version's rules.

## 0.3.0 (2026-12-09)

**Changes you must make**

- The package ships built JavaScript and type declarations in `dist/`, not
  its TypeScript source. The `epicenter` command is `dist/command/bin.js`: a
  service job or script that runs `node_modules/@epicenter/core/src/...`
  directly must point at `dist/` instead. Imports of `@epicenter/core` and
  `@epicenter/core/browser` are unchanged.

**Changed**

- A page's project no longer needs `allowImportingTsExtensions`, and core's
  code is no longer type-checked under the page's settings, so strict options
  such as `exactOptionalPropertyTypes` work.
- An action that throws before it answers is answered `Threw` and logged the
  same way from the command line, HTTP, MCP and a schedule. Schedules
  previously had no such catch.
- `epicenter serve restart` classifies a refusal the way every other command
  does: a serve that refuses the request exits 2, not 1.
- An app's `ui` folder is always checked against the home's records,
  including in tests.
- A 404 from serve is reported like any other status; the message for a serve
  older than `serve restart` is gone.

## 0.2.0 (2026-12-09)

**Changes you must make**

- A page imports from `@epicenter/core/browser`; `@epicenter/core/client` is
  gone. The `@epicenter/core/action` entry is gone; import from
  `@epicenter/core`.
- An app serves a page only from the folder it names as `ui`. Serve refuses a
  `ui` folder that is the home or holds its `data/`, and keeps a page's scripts
  to its folder.

**Added**

- `epicenter serve restart` asks the running serve to check its code and
  restart in place; `epicenter serve check` says whether the home's code loads
  without starting anything.
- `/apps/` is a launcher of every app's page, named and pictured by its
  manifest, and installable as one web app.

**Changed**

- Serve reads no `.env` and starts from any folder inside the home.

## 0.1.0 (2026-12-02)

The first release: `defineData`, `defineAction`, `defineEpicenter` and fields
for a home's `epicenter.ts`, a client for an app's page, and the `epicenter`
command, which serves every action to the command line, MCP and HTTP.
