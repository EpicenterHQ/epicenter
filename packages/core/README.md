# @epicenter/core

The runtime a home's `epicenter.ts` imports to define its records, apps,
actions and schedules; the browser client apps call those actions through;
and the `epicenter` command that serves them over HTTP, CLI and MCP.
Runs on Bun.

TypeScript declarations and JSDoc are the source of truth for API
signatures (`@epicenter/core`, `@epicenter/core/browser`,
`@epicenter/core/files`, `@epicenter/core/mcp`,
`@epicenter/core/records`, `@epicenter/core/markdown`,
`@epicenter/core/document`, `@epicenter/core/oauth`). This README covers the runtime contract,
operations and the decisions a contributor should not undo by accident.

## A home

The command walks up to `epicenter.ts`, stopping at a Git root if it finds
one, without loading application code.

```txt
~/Epicenter/
  package.json     Bun dependencies, scripts and exports
  epicenter.ts     the program serve imports once
  data/            Markdown records, exports and attachments
  actions/         action modules imported by epicenter.ts
  apps/            browser apps mounted by URL
  .epicenter/      this computer's working state, private (0700) and Git-ignored
```

```ts
// epicenter.ts
import { defineEpicenter } from '@epicenter/core';
import { staticFiles } from '@epicenter/core/files';
import { mcpHandler } from '@epicenter/core/mcp';
import * as writing from './actions/writing';
import launcherApp from './apps/launcher/index.html';

const files = staticFiles(import.meta.dir, {
  prefix: '/files/',
  allowDotfiles: ['.agents'],
  list: true,
});
const mcp = mcpHandler({ writing: { add: writing.add } });

export default defineEpicenter({
  origin: 'https://studio.example.com:4747',
  actions: { writing },
  apps: { '/': launcherApp },
  schedules: {
    'nightly-check': { cron: '0 4 * * *', action: 'writing.check' },
  },
  fetch: (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === '/files' || pathname.startsWith('/files/')) return files(request);
    if (pathname === '/mcp') return mcp(request);
    return undefined;
  },
});
```

### Publish an action

A namespace is a map of actions. The import above publishes every runtime
export from `actions/writing.ts`. To expose just one, use
`actions: { writing: { add: writing.add } }`. An app at any mounted URL
can call it as `client.writing.add`. An app can call actions from several namespaces, and the same action can serve several apps or none.

```ts
// actions/writing.ts
import { defineAction, field } from '@epicenter/core';
import { saveNote, checkNotes } from '../lib/notes';

export const add = defineAction({
  description: 'Save a note',
  input: { body: field.text() },
  run: ({ body }, { signal }) => saveNote(body, signal),
});

export const check = defineAction({
  description: 'Report unreadable notes',
  run: () => checkNotes(),
});
```

Give `input` a map of named fields, not an outer `Type.Object`. Mix field
helpers with TypeBox schemas, including optional fields, arrays and nested
objects. Reuse maps with spread: `input: { query: field.text(), ...pagination }`.
Core builds a closed TypeBox object at `action.input` so misspelled keys fail
validation. A direct function call skips runtime validation.

Omit `input` when there are no fields. For progress, type the second argument
as `{ update, signal }: ActionContext<Progress>` from `@epicenter/core`.
Callers still use `{ onUpdate, signal }`.

### Returning data and reporting failures

**Return data for success. Return errors a caller can act on. Let unexpected
failures throw.** A handler can be synchronous or asynchronous. Direct calls
and browser calls both resolve to a Wellcrafted Result.

```ts
import { defineAction, Err, field } from '@epicenter/core';

export const get = defineAction({
  description: 'Read a note by ID',
  input: { id: field.text() },
  async run({ id }) {
    const note = await findNote(id); // returns a note or null
    if (!note) return Err({ name: 'NoteMissing' as const, message: 'No such note', id });
    return note;
  },
});
```

```ts
const { data, error } = await client.notes.get({ id });
if (error?.name === 'NoteMissing') showMissing(error.id);
else if (error) showError(error.message);
else showNote(data);
```

- Return JSON data, including `null` for no value. Epicenter wraps it in
  `Ok`. If a library already returns `Ok` or `Err`, return that Result
  directly. A named error from `defineErrors` keeps its fields and literal
  name. Don't `unwrap` an expected failure: that turns it into a throw.
- Exceptions and rejected promises become `Threw` with a message. The
  caller sees the message, not the stack. Keep private details out of it.
  A throw doesn't prove a write failed. Remote calls can also report
  `NotStarted` (never began) or `Unreachable` (outcome unknown).
- Only a top-level object with exactly `data` and `error` as its own keys
  is reserved for a Result. An invalid pair is a failure. To send such a
  record as data, return `Ok(record)`. Nested Results and records with
  additional keys are ordinary data.

Direct calls skip Serve's input validation and JSON serialization. When
migrating tests, check `answer.error` rather than expecting a rejected
promise. A caller that wants exceptions can explicitly unwrap the answer.

**Migrating from 0.21:** Rename `ui` to `apps` in `defineEpicenter` and
read `listing.apps` instead of `listing.ui` from `GET /actions/`. Upgrade
the CLI, server and launcher together. Keep URL keys and action names as
they are. Moving source files into `apps/` is optional.

**Migrating from 0.17:** drop the `readOnly` action hint. It never enforced
permissions. Remove namespace descriptions and unwrap each
`{ description, actions }` to its action map. Replace `run(input, update, signal)`
with `run(input, { update, signal })`. The definition and discovery response
both use `actions.writing.add`: discovery returns `{ description, input }`
instead of a function. Update consumers of the old app objects and the CLI together
with Serve. POST paths and app URLs do not change.

### Local state

Local means local to the process or browser that opened the store. For example,
`bun.document('tasks', schema, { directory: join(home, '.epicenter', 'documents') })`
from `@epicenter/bun` gives an action a document in a specific home. The browser calls the action,
not the store. Opening a same-named document or database in the browser
uses independent storage. Document sync is explicit; SQL files do not sync.

After upgrading from the old layout, stop the old server before starting
the new one: the home lock and restart socket now live in `.epicenter/run/`.
Rebuild the apps with `epicenter build` before serving.

`.epicenter/` belongs to this computer: built apps live in
`.epicenter/build/<key>/` and in-progress writes in `.epicenter/tmp/`.
Serve creates `.epicenter/` as mode `0700` with its own `.gitignore` before
any module runs. Modules that keep live SQLite stores or outboxes there own
their own paths; deleting `.epicenter/` removes them.

## Standalone CLI

Call `main({ notes, tasks })` from `@epicenter/core/cli` in a local script
with your action namespaces. It runs actions directly, without a server.

```sh
bun cli.ts                       # list namespaces
bun cli.ts tasks                 # list actions
bun cli.ts tasks add --help      # see the input schema
bun cli.ts tasks add '{"title":"Buy groceries"}'
bun cli.ts tasks list            # omitted input means {}
```

Supply one JSON object, not a flag per field. Validation runs before the
action, and nested objects, arrays and strings keep their JSON types.

## The command and serve

```txt
epicenter                            namespaces, apps and schedules in this home
epicenter <namespace>                      list actions in a namespace
epicenter <namespace> <action> [<input>]   run an action with an optional JSON object
  [--stdin <field>]                  read a string field from stdin (up to 16 MiB)
  [--file <field> <path>]            attach a file, or - for stdin
epicenter serve                      serve apps, actions and schedules on 127.0.0.1:4747
epicenter serve restart              check the program, then replace serve in place
epicenter serve check                validate the program without starting jobs
epicenter build [<path>]             build every app or one mount, e.g. epicenter build /pi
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
- `epicenter build` uses the home's Vite installation. By default the home
  config supplies plugins and URLs are relative. Put a `vite.config.*` beside
  a mounted `index.html` to build that app as its own project instead.
  Vite runs in the app's folder, so set its public base to the mount path.
  Core passes a fresh folder as `--outDir`. Framework adapters such as
  SvelteKit's static adapter should write their final site to
  `process.env.EPICENTER_SCREEN_OUTPUT`. Include `index.html` at its root.
- Independent app projects build in parallel (half the available CPUs,
  rounded up, at most eight by default). Set `EPICENTER_BUILD_JOBS=1` to
  serialize them. A shared project folder or home config serializes the batch.
  Each successful build replaces only its own `.epicenter/build/<key>/`.
  Failed mounts keep their previous builds. Serve picks up changes without
  a restart.

### Application authorization

Local-only apps need no registration. For Cloud access, register the app
with the issuer once. The public client ID identifies the app, not a user or
a destination. Each user chooses a space when approving data access.

In [Browser](../browser/README.md) or [Bun](../bun/README.md), request only
the capabilities you need with `await cloud.connect({ ...registration, space: true })`.
Check the Result before using `data.space`. Request `model: true` instead
for Intelligence, or include both flags for both handles. Browser uses an
HTTPS callback; Bun needs a registered loopback port and a URL presenter. Bind each local replica
to its original destination on first exchange. Connecting alone sends
no edits. Reconnect explicitly after expiration. Applications never read
or persist a refresh token.

The operator CLI and private Studio pairing are separate from application
OAuth. Their credentials cannot stand in for a space connection.

### Reach it from other devices

Serve listens only on `127.0.0.1`. Expose it only over a private network
such as Tailscale (`tailscale serve --bg 4747`), never publicly.

### HTTP routes

| Route | What it answers |
| --- | --- |
| `GET /actions/` | `actions[namespace][name]` (description and input schema), `apps` (mount paths), schedules and `startedAt` |
| `POST /actions/<namespace>/<action>` | NDJSON: `{"update": ...}` per update, then `{"answer": {data, error}}` |
| `GET <mount>/<file>` | the mounted page from `.epicenter/build/<key>/` |
| `*` (optional `fetch`) | standard 1-arg Web Fetch handler in `defineEpicenter({ fetch })` for redirects, `staticFiles()` from `@epicenter/core/files`, `mcpHandler()` from `@epicenter/core/mcp`, or any Fetch router |

Local process control (`epicenter serve restart`) listens on
`.epicenter/run/serve.sock` (mode `0600`), never over HTTP.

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

- **Mounted apps** are the only pages trusted to call actions.
  Their CSP locks `script-src` to the mount (only `/assets/` for root) (and `frame-ancestors 'self'`,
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
  not to an app or namespace. Several modules can share one collection.
  Removing an app or changing an action address doesn't move its records.
- **Strong invariants built in + 1-arg `fetch` escape hatch.**
  `defineEpicenter` owns `origin`, `actions`, `apps`, and `schedules`.
  Redirects, sandboxed file serving (`@epicenter/core/files`), and MCP
  (`@epicenter/core/mcp`) are opt-in Web Fetch handlers mounted in `fetch`,
  still wrapped in `serve`'s outer guard, compression, and default
  `CSP: sandbox`. Restart lives on `.epicenter/run/serve.sock` (mode `0600`),
  keeping process control off HTTP.
- **App paths are independent of action names.** A launcher reads the
  `apps` array from `GET /actions/` and can load each mount's manifest.
  Mounting a page creates no CLI commands, MCP tools or browser action groups.
  Mounts use lowercase name segments without a trailing slash; `/actions`
  is reserved. The longest matching mount wins. `/agents/pi` redirects to
  `/agents/pi/` so relative URLs work. Build keys are flat: `agents+pi`
  and `_root` for `/`. Rebuilding a parent never replaces a child.
- **Root shares the origin with custom routes.** A page at `/` owns
  `/`, `/assets/` and top-level files such as `/sw.js` and `/manifest.webmanifest`.
  Put its script bundles in Vite's default `assets/` folder. A root service
  worker covers the whole site: intercept only that build's URLs. Other paths
  such as `/files/...` remain available to `fetch`.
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
  serve still listens so `GET /actions/` and `.epicenter/run/serve.sock`
  (`epicenter serve restart`) remain available to diagnose and recover,
  while app paths and `fetch` return 404 and schedules stay stopped.
- **Opt-in MCP by typed action references (`@epicenter/core/mcp`).**
  Homes that do not mount `mcpHandler` expose no MCP endpoint. Optional
  uploads are omitted from MCP schemas; required uploads are refused. MCP
  sends no server instructions (agents read action descriptions and the
  home's own `AGENTS.md`).
- **Releases reproduce the exact bytes tested in a home.** `prepack` builds
  `dist/` from source, and `release --publish` refuses to publish unless the
  freshly packed tarball is byte-identical to the one pinned in the home's
  `vendor/` folder.

## Isolated WASM pages

For a page using shared WebAssembly memory, put a file named
`cross-origin-isolated` in that page’s Vite `public/` directory. Serve
sets COOP `same-origin` and COEP `require-corp` on that build and permits
WASM compilation without allowing arbitrary JavaScript evaluation. Test
cross-origin resources and sign-in popups before enabling this: a popup
can lose its opener. Other pages keep their existing policy.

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

## Start with the URL you know

```ts
import * as http from '@epicenter/core/http'

const board = http.document('https://example.org/boards/today')
const lessons = http.records('https://example.org/courses/mandarin')
const assets = http.files('https://example.org/assets')
```

These are ordinary named exports. If a browser module also uses the DOM's
`document`, try `import { document as httpDocument } from '@epicenter/core/http'`.
The local name is yours. No discovery request, shared root, or registration. An exchange goes to the document URL itself. Record keys
and relative file keys go beneath their respective URLs.

A URL-only document is for a **public, permanent** address. The replica stores
that exact URL and pins generation 1. Never recycle it for a different owner
or document. Changing the path is a different binding, even on the same host.
Queries and fragments aren't allowed. The SDK can't detect a server that
silently replaces the content at the same URL and reuses the same generation.

For an authenticated document, keep the grant separate from the URL:

```ts
const privateBoard = http.document(url, { documentId, generation, signal, send })
```

Use the verified owner-scoped ID and generation, not a display name. Private
and public bindings aren't interchangeable. For records and files, pass
`{ signal, send }` when necessary. By default requests omit credentials and
reject redirects. A connection's `send(url, init)` must check the target
before attaching credentials, preserve cancellation and reject redirects.

## One read-only file mount

```ts
import { directory } from '@epicenter/bun'
import * as serve from '@epicenter/core/serve'

const assets = directory('./downloads')
// Inside an authorized route:
return serve.file(request, assets, key)
```

Use a trusted directory. The decoded key can include subdirectories. No listings, hidden files, uploads or deletes. On the client
`await assets.get(key)` returns a Blob or undefined for 404. Other HTTP
failures reject. A download buffers the file on the client; use Fetch
directly to stream very large files.

## One collection over Fetch

```ts
import { markdown } from '@epicenter/bun'
import * as serve from '@epicenter/core/serve'

const lessons = markdown('./course-material')
// Inside a route that has already authorized this collection:
return serve.records(request, lessons, params.key, { readOnly, signal })
```

Omit the key to list. GET reads the original Markdown, PUT compares the
original text before replacing it and DELETE requires that same comparison.
The host owns access control and supplies a decoded key, never a path.
Set `readOnly` for readers and abort the grant signal on revocation. An
already committed change cannot be rolled back by canceling the request.

A schema-free folder exposes `sources` alongside its structured methods.
A typed collection deliberately doesn't: raw writes would bypass validation.
The route also accepts stores that already implement paged lists, reads
and conditional writes. It doesn't depend on Bun or Elysia.

## One document over Fetch

Use `serve.document` from `@epicenter/core/serve` after the host has
authorized a request for a specific document. The handler does not choose
a route, look up a user or open a database.

```ts
import * as serve from '@epicenter/core/serve'

return serve.document(request, board)
```

Here `board.exchange` returns a Fetch Response with the Yjs difference,
state vector and generation. The store must check the generation, validate
updates and persist changes before acknowledging them. Honor cancellation
before writing: aborting a request cannot roll back a committed edit.

Optionally provide `watch: { generation, listen }`. Send the initial difference
and then subsequent updates. End the subscription on reset or loss of access.
Without a watch, the handler returns 406 for a stream request and the client
can continue exchanging changes. On a protected route, the host must supply the
authorized exchange and enforce its lifetime and read-only restrictions.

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
