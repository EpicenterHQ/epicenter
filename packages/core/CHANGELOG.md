# Changelog

Each version of `@epicenter/core` on npm, newest first. A version that makes
an Epicenter change something to keep working raises the middle number; those
changes are listed first, under **Changes you must make**. Each version is
tagged `@epicenter/core@<version>` at the commit it was packed from.

## 0.5.0 (unreleased)

**Changes you must make**

If you used the development console, replace the top-level `review` option
on `defineAction` with `console.confirm`. Supply a final button `label`,
a `warning` when the inputs alone do not show the consequences, and
`danger: true` for a destructive button. For example, use
`console: { confirm: { label: 'Discard reply', danger: true } }`.
The console reports a received response without inferring delivery.
Keep `readOnly: true` on repeatable lookups.

Import `query` and `mutation` from `@epicenter/core/browser`. Replace
`action.query(input)` with `query(action, input)` and `action.mutation`
with `mutation(action)`. Pass the action itself to components that used
to accept its query method. Direct calls and cache keys stay the same.

`@epicenter/core` now depends on `wellcrafted` 0.48, where `keyed`, `query`
and `mutation` replace `resultQueries` and `resultMutations`. A page that
calls those two replaces them when it takes this version: key the functions
once with `keyed(['notes'], { read, change })`, then use
`query(notes.read, input)` and `mutation(notes.change)`. `query` and
`mutation` from `@epicenter/core/browser` work as before on actions, and are
the same helpers.

Move `mcp: false` from fields to the action to exclude it from MCP.
Uploads are omitted automatically. For a separate media type, migrate
JSON callers to `{ "audio": { "bytes": "YQ==", "type": "audio/webm" } }`
and read `audio.type`. Remove the old hint once callers have moved.
Declare uploads only at the top level of an action. Use `field.files`
for a list. Scheduled inputs take encoded bytes, never a live Blob.

Upgrade the CLI and home together. A listing now marks uploads with
`x-epicenter-upload: { maxBytes }`. Single uploads use an object and
named lists add an optional `type` to each entry. Multipart requests
and bare base64 strings still work. To require a nonempty list, pass
`min: 1` to `field.files`.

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
