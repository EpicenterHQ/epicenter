# @epicenter/core

What a home's `epicenter.ts` imports to define its records, apps and
actions; the client an app's UI (its browser side) calls those actions
through; and the `epicenter` command, which serves them to the command
line, agents (MCP) and UIs.
A home depends on it and runs it with Bun.

A home is one program, composed in its root `epicenter.ts`. The rules it
keeps are under [Decisions](#decisions).

## A home

[Start with a reading list](https://github.com/EpicenterHQ/epicenter/blob/main/packages/core/starter/README.md) to try a one-file project.
The command walks up to `epicenter.ts`, stopping at a Git root if it finds one.
Keep the entry point in a trusted code folder. A command can find the home
without loading any application code.

```txt
~/Epicenter/
  package.json     ordinary Bun dependencies, scripts and exports
  epicenter.ts     the program serve imports
  data/            record files, exports and attachments
  apps/            code only: each app is a function epicenter.ts calls
  .epicenter/      this computer's working state, private and ignored by Git
```

```ts
// epicenter.ts
import { defineData, defineEpicenter, field } from '@epicenter/core';
import { writing } from './apps/writing';

export const data = defineData(import.meta.dir, {
  notes: {
    description: 'writing note',
    fields: { kind: field.select(['thought', 'quote', 'link']) },
  },
});
export type Data = typeof data;

const notes = writing(data);
export default defineEpicenter({
  data,
  actions: { writing: notes },
  mcp: ['writing.add'],
});
```

```ts
// apps/writing/index.ts
import { Type } from 'typebox';
import { defineAction, field, timeId } from '@epicenter/core';
import type { Data } from '../../epicenter';

export function writing({ notes }: Data) {
  const add = defineAction({
    description: 'Save a thought, quote or link, named by the time',
    input: {
      body: field.text({ pattern: '\\S' }),
      kind: Type.Optional(field.select(['thought', 'quote', 'link'])),
    },
    run: ({ body, kind = 'thought' }) => notes.create(timeId(), { body, kind }),
  });
  return { description: 'Notes for later writing', actions: { add } };
}
```

## Data

`defineData(dir, spec)` gives one handle per key. `data.notes` reads and
writes `data/notes/<id>.md`, whose front matter holds the declared fields as
one JSON value per line and whose body is the rest of the file. A handle
has `get`, `create`, `patch`, `edit` and `delete`, each answering a
Wellcrafted Result, and `list`, answering one Result per record:

- A read that does not fit its fields is `Misfit`, naming the file and each
  line that does not fit. Repair it by editing the file or with `patch`.
- `create` refuses a record already there with `Exists`; `patch` refuses a
  missing one with `Missing`.
- `edit` computes a change from the record and writes it with nothing else
  in this process changing the file between the read and the write.
- A write replaces the whole file at once, changes only the lines it names,
  keeps every other line byte for byte. A link under `data/` is followed,
  for reads and writes alike.
- A field that holds another record's id is `field.text()`. A write does
  not check that the record is there: deleting one can leave an id that
  points to nothing, so an app that needs the record checks for it.

`defineData` touches no file. A handle generates no actions.

## This computer's state

Visible folders are yours. `.epicenter/` is this computer's:

```txt
.epicenter/
  ui/<app>/          an app's built UI, which epicenter build writes
  tmp/               writes in progress
```

A home with live collections can keep each collection's store in
`.epicenter/data/<collection>.sqlite`. That file may hold edits newer than
the exported Markdown. An app's outbox may also contain the only copy of
pending work. Keep these separate from the UI builds that Core replaces.

Deleting `.epicenter/` removes app state. Some apps keep their live records
there. Check what the app stores and how to recover it first. Git can restore
anything already committed, and `epicenter build` makes the UIs again.
[Where edits count](../../docs/vision.md#where-edits-count)

Choose paths in `epicenter.ts` relative to the home. For example, a home
that already keeps Mail's sign-ins and pending work in `.epicenter/apps/mail`
can pass that directory directly. Registering an app creates no state folder.

```ts
import { join } from 'node:path';
import { defineEpicenter } from '@epicenter/core';

const local = join(import.meta.dir, '.epicenter');

export default defineEpicenter({
  actions: { mail: mail(data, join(local, 'apps/mail')) },
});
```

An app reads and changes its files with Node and Bun. The library adds one
call, because Node has no safe whole-file write:

```ts
import { replaceFile } from '@epicenter/core';

replaceFile(join(state, 'settings.md'), text);
new Database(join(state, 'cache.sqlite'), { create: true });
```

Serve makes `.epicenter/` readable by its owner alone (0700), with its own
`.gitignore`, before any app runs.

## Actions and apps

`defineAction({ description, input, run })` types `run`'s input by its
fields. `run` returns `Ok(data)` or `Err(error)`, where `data` is JSON:
`null` for nothing, never `undefined`, so a UI receives the type `run`
returned. A property may be `undefined`; it arrives absent. `run` may
report progress through its second argument:

```ts
async run({ recheck = false }, update: Update<{ checked: number }>) {
  update({ checked: 1 });
  return Ok(null);
}
```

Its third argument, `signal`, aborts when the caller is gone: a UI was closed
or abandoned the call, the command stopped, or the connection dropped. An
action that ignores it runs to the end. One that only streams, such as a
feed of changes, returns when it aborts.

Group functions under `actions` and register trusted HTML entry points
under `apps`. A group can serve the CLI, MCP and schedules without a UI.
A dashboard can call several groups without defining any actions of its own.

```ts
import dashboard from './dashboard/index.html';

export default defineEpicenter({
  actions: { writing: { add } },
  apps: { today: dashboard },
  mcp: ['writing.add'],
});
```

A name in both maps gives the action group a screen. A group can be a map of
functions or `{ description, actions }` to give it a listing description. Use `actions: {}` for
a home with only screens. The normalized `registrations` supply the typed browser client and server.

Under Bun the import is an `HTMLBundle`, whose `index` is the page's path.
The page is named `index.html`, and its folder is what
[`epicenter build`](#build-a-ui) builds. Its name is its key in
`defineEpicenter({ actions, apps })`. Serve refuses an app or
action name that is not lowercase letters, digits and dashes, starting
with a letter, since an MCP tool is `<app>_<action>`; the type refuses an
app named `serve` or `build`, the command's own words. The browser reserves
`then` for promise handling at both levels. Serve also refuses an input
schema that does not compile, such as a raw `pattern` that is not a regular
expression; every call runs the check compiled then, so it cannot fail a
call. An action whose `run` returns something other than a Result, data
JSON cannot carry, or an error named `NotStarted`, `Threw` or `Unreachable`,
which only Epicenter answers, answers `Threw`. Select tools with `mcp: ['writing.add']` in the home. Omit `mcp` for no tools.
Leave actions such as sending as the owner out of the home’s MCP list.

### Binary input

Declare a top-level action field such as `audio: field.blob({ maxBytes: 15 * 1024 * 1024 })`.
The action receives a web `Blob` without a filename. For ordered files,
declare `attachments: Type.Optional(field.files({ maxItems: 4, maxBytes: 10 * 1024 * 1024 }))`.
Direct callers and pages pass a `File[]`. The action receives the names and
contents in order, including duplicate names. Validate names before using
them as paths. The byte budget covers the entire list. Use a direct call or mutation for uploads. Query keys cannot
distinguish blobs. Like other field constraints, serve checks the size for
remote callers. Check it in the action too if direct calls need that limit.

- Run `epicenter speech transcribe --file audio ./clip.webm`. Put any
  JSON argument first and repeat `--file` for other fields. The CLI reads
  the file locally. Serve never opens a client path.
- For stdin, use `epicenter speech transcribe --file audio - < clip.webm`.
  One field may read stdin. The CLI checks the server's schema before
  reading, buffers until EOF and stops at `maxBytes` (16 MiB if omitted).
  Repeat `--file attachments PATH` for a file list. A pipe in a list
  gets the name `stdin`. Paths contribute only their basename. Use `./-`
  for a file named `-`.
- Send files over HTTP as multipart. JSON can omit optional uploads or
  send an empty list. Encoded file contents are rejected before the action
  runs. A scheduled action can take a saved record ID and read it at run time.
- MCP omits optional uploads and rejects grants requiring uploads. Every
  other input is available to the tool. For a smaller input, define a narrower
  action. For example, pass a saved recording ID. Field-level `mcp: false`
  and schemas carrying the old `x-epicenter-mcp` marker are rejected to
  prevent a previously hidden input from becoming available by accident.
- A file-only multipart request can use the field name directly, for example
  `curl -F audio=@clip.webm http://localhost:4747/actions/voice/transcribe`.
  Repeat a file-list field once per file. The browser client preserves type hints and mixed
  JSON fields by posting multipart on the same action URL. A text part
  named `input` contains the JSON object with each upload represented by
  its type hint, for example `{"audio":{"type":"audio/webm"},"language":"en"}`.
  A file part named `blob:audio` carries the bytes. Use an empty type
  when unknown. For lists, pair each entry of the metadata array
  `[{"name":"a.txt","type":"text/plain"}]` with a file part of the same
  field in order. Treat names and hints as untrusted.

## Write an app

An agent adding an app to a home needs only this section and the Tasks app
in the repository README.

1. **Declare its records** in `defineData` in `epicenter.ts`, as
   `{ description, fields }`. Name a kind for what it holds; it need not
   match the app (app `reading`, records `books`). Every record also has an
   optional free-text `body`; keep anything an action looks records up by,
   or sets, in a field.
2. **Write `apps/<app>/index.ts`**: a function that takes the handles it
   uses. Register its actions under `actions` in `epicenter.ts`. When it
   has a screen, import its HTML entry point and name it in `apps`.
3. **Check it**: `bun check`, then `epicenter serve restart` (or
   `epicenter serve check` before serve is running). The restart checks only
   that the program loads, so a misspelled field passes it and fails the
   first call; the typecheck catches it first.

Fields are required unless wrapped in `Type.Optional()`.

| Field | Holds | Options |
| --- | --- | --- |
| `field.text()` | a string | `pattern`, `minLength`, `maxLength` |
| `field.integer()`, `field.number()` | a number | `minimum`, `maximum` |
| `field.date()` | a day, `2026-12-10` | |
| `field.datetime()` | a moment, as ISO text | |
| `field.boolean()` | `true` or `false` | |
| `field.select(['to-read', 'reading', 'finished'])` | one of the values | |
| `field.list(field.text())` | a list of one field | `minItems`, `maxItems` |
| `field.blob()` | binary upload (`Blob`) | `maxBytes` |
| `field.files({ maxItems, maxBytes })` | ordered `File[]` uploads | optional `minItems` |

The helpers return TypeBox schemas. Import `{ Type }` from `typebox`.
Use `Type.Optional(field.date())` or `Type.Optional(existingField)` for a
property the caller may omit.
Use TypeBox directly for other constraints and nested structures.
Replace legacy `min` and `max` with the keywords for the field's type above.
An unsupported option stops the declaration from loading.

A handle, such as `books`:

```ts
books.create(timeId(), { title, status: 'to-read' }); // refuses an id there with Exists
books.patch(id, { status: 'reading', started: localDay() }); // names only what changes; refuses a missing id with Missing
books.get(id);
books.delete(id);
const { oks, errs } = partitionResults(await books.list());
return errs.at(0) ?? Ok(oks.map((r) => r.data)); // each as { path, id, body, ...fields }
```

`timeId()` makes an id that sorts by time. `localDay()` is today on the
owner's calendar; `new Date().toISOString()` is tomorrow every evening in
the Americas.

An action refuses with an error whose name is fixed text, and `next` names
the command that helps. The command prints it as `Run: <next>`:

```ts
const matches = all.filter((b) => b.title === title);
if (matches.length !== 1)
  return Err({
    name: 'NoSuchBook' as const,
    message: `${matches.length} books are titled "${title}"`,
    next: 'epicenter reading list',
  });
```

Without `as const` the name widens to `string`, and `defineEpicenter`
refuses the app with a type error that says so; `defineErrors` makes named
errors for an app that has several. Ids are long, so where a person would
name a record ("finish Dune"), take the name and look it up, as above.

## The command and serve

```txt
epicenter                            every app in this home
epicenter <app>                      what an app can do
epicenter <app> <action> [<input>]   run an action with an optional JSON object
  [--stdin <field>]                  read a string from stdin
  [--file <field> <path>]            add a file, or use - for stdin
epicenter serve                      run all apps and schedules on loopback
epicenter serve restart              ask the running serve to check its code and restart
epicenter serve check                validate the program without running jobs
epicenter build [<app>]              build every app's UI, or one app's, with Vite
```

Run local commands from any folder in the home. `epicenter serve`
moves to the home's folder, imports `epicenter.ts` once, and
listens on 127.0.0.1, port 4747 by default. To use another port, put
`--port 5180` before the command on both the server and the client. The
folder check still prevents a command from acting on a different home. It reads no `.env`. A variable
from the shell or a service job still arrives in `process.env`; a home keeps
its secrets where it chooses, such as a file under `.epicenter/` that its
own code reads. Every other command asks serve and runs no app code, except
`serve check` and `build`.

### Hosted profiles (invite-only pilot)

The pilot requires the hosted OAuth build. Choose a local profile name
such as `study`. Each login requests one app for an hour. The defaults are
Notes and read access. Use the displayed code at the address printed by the
command. Check the account, app and permission before approving.

```sh
epicenter login --profile study --app zhongwen --access edit
epicenter --profile study
epicenter --profile study zhongwen
epicenter --profile study --json zhongwen entries
epicenter logout --profile study
```

Read allows `entries` and `get`. Edit adds `write`, which takes a key,
the full original `base` (null for creation) and the full `next` value.
Use `--json` after the name for machine-readable discovery and complete
`{data,error}` answers, including the current record on conflict. Reread
after an interrupted write. Unsent browser edits stay in that browser.

Login stores the grant in the operating system's credential store. Sign out
of the profile to switch accounts or replace a live grant. Anyone who can
invoke the CLI with your credential store can use your profiles.

#### Use a profile from Bun

After login, give a script the profile name, the full account ID you verified
and the intended app. Keep the grant in the system credential store. For example,
inspect the actions and read the records available through the study profile.

```ts
import { openProfile } from '@epicenter/core/profile'

const account = process.argv[2]
if (!account) throw Error('Supply the expected account ID.')
const { data: words, error } = await openProfile({
  profile: 'study', account, app: 'zhongwen',
})
if (error) throw error
console.log(words.access, words.actions)
const listed = await words.call('entries')
if (listed.error) throw listed.error
```

Each action lists its input schema. Check the result of each entry before
copying. For an edit grant, pass the object directly to
`words.call('write', { key, base, next })`. The original and replacement
stay out of shell arguments. Results are dynamic, so check their shape
before using them. Calls never retry a write automatically.

### Call a home from another computer

Install the CLI on the client and use the same trusted HTTPS origin you
open in your browser. The client needs no copy of the home or its apps.

```sh
STUDIO=https://studio.example.ts.net:4747
epicenter --url "$STUDIO"
epicenter --url "$STUDIO" reading
epicenter --url "$STUDIO" reading list
```

Put `--url` first on each call. The address selects the destination even
inside another home. Use an origin with an optional port and no credentials,
path, query or fragment. The CLI refuses redirects and permits plain HTTP
only for loopback testing. Files passed with `--file` come from the client.
The private network still controls access to the entire home. Check the
address before sending data. If a reply is lost, check the home before
repeating a write.

`--port`, `serve` (including `check` and `restart`) and `build` stay local.

### Pass text to an action

If your home has a `capture add` action with a string field named `text`,
you can send it a thought without putting the words in a process argument.

```bash
printf '%s' 'Ask Sam about the essay' | epicenter capture add --stdin text
epicenter --url "$STUDIO" capture add '{"at":"2026-12-17"}' --stdin text < thought.md
```

Put the optional JSON object first. Use `--stdin` once for a declared
string field. You can also pass named files with `--file`. Only one field
can read stdin. The CLI preserves whitespace and line breaks. It exits 2
before calling the action on empty or blank input, invalid UTF-8, a read
error or more than 16 MiB. The action’s own limits still apply.

A pipe ends the same way whether the producer succeeded or failed after
writing some bytes. Even `set -o pipefail` can only report that failure
after the pipeline runs. For writes, wait for the producer to succeed first.
This shell example drops trailing newlines. The
[Whispering example](../../apps/whispering/README.md#send-one-dictation-to-capture-on-another-computer)
preserves them with Bun.

```bash
text=$(whispering dictate) && printf '%s' "$text" | epicenter --url "$STUDIO" capture add --stdin text
```

### Restart it after changing code

```txt
$ epicenter serve restart
serve restarted: epicenter 0.2.0, 12 apps
```

Serve runs `epicenter serve check` in a throwaway process. If the program
does not load, serve keeps running the old code and the command prints the
problem and exits 2. If it loads, serve stops what it started and replaces
itself in place with `execve`: the same pid, the same terminal or service
job, the same log, a fresh import of the library the home has installed
now. The command then waits up to 60 seconds for the new serve's listing.
It works the same in a terminal, under launchd
or systemd, and from a phone, since any caller the guards pass may post to
`/serve/restart`.

A restart asks nothing of running work. It cuts every call under way and
stops every process serve started: SIGTERM, about three seconds to finish,
then SIGKILL. An app picks up from what is on disk, as after a power cut. A
restart asked from inside serve, such as from a chat's shell, stops that
shell before the command can report; run bare `epicenter` afterwards, which
prints how long ago serve started.

Two cases get past the check. A file that changes between the check and the
restart can leave the new serve with no apps and one problem; fix the file
and restart again. And a new serve that cannot start, such as when
`execve` fails, exits: in a terminal it stays down, and a service job starts
it again.

`epicenter serve check` is the same check by hand. It imports the program,
prints the problem and exits 0 or 2. It takes no lock, binds no port and
prepares no `.epicenter/`, so it runs beside a serve.

The command's shebang passes Bun `--no-install --no-env-file`. A service job
that runs `bun <path to the bin> serve` skips the shebang, so it passes both
flags itself; a home with no `.env` loses nothing by forgetting.

### Open your Epicenter

Visit [your home](http://127.0.0.1:4747/) while `epicenter serve` runs.
Core ships this interface. It works before you build an app's own UI.
The sidebar holds three views. On a phone, tap the menu to open it.

- **Apps** lists every app. Open a built page by its name or use the
  terminal button beside it to browse its actions. Until a page is
  built, or if the app has no page, its name opens the action list.
- **Data** reads collections you choose to share. Pass `data` from
  `defineData` to `defineEpicenter({ actions, apps, data })`, or a selection such as
  `data: { books: data.books }`. Each collection supplies a description,
  fields and a read-only `list()` returning one Result per record. To show
  live records, supply a reader of the live store. Opening a collection
  loads its whole list. Use Refresh to see changes. Star a collection to
  pin it to the sidebar. Favorites stay in this browser. When storage is
  unavailable they last for the open tab.
  Relative Markdown file links in a record open under `/files/` from
  the record’s folder. The rest of the body stays plain text.
- **Files** browses the same tree as `/files/`. An export can lag behind
  the live record. Opening a file goes to its read-only address.

To label a command, pass `console: { title: 'Add task' }` to `defineAction`.
Add `detail` to distinguish providers. Use `console: { addressOnly: true }`
for a protocol such as `notes.sync`. Its full address and direct link still
work. This affects discovery only. Multiple registrations of the same action
appear once in global results. Choose an action, fill in the
required fields and check the optional ones you want to send. Use JSON
for nested values. Ordinary edits need no extra options. Set
`readOnly: true` only on a lookup you can safely repeat. The console trusts
that declaration when deciding whether to warn after an interruption.
To show the inputs
before running, set `console: { confirm: { label: 'Publish' } }` on the
action. Include a `warning` when the fields alone cannot show what will
happen. Add `danger: true` for destructive buttons.
Cancel returns to the draft. **Stop waiting** closes the connection.
The action may still finish. If the outcome is unknown, check what
happened in the app or with another action. **I checked the
outcome** enables Run again without submitting anything.

Text answers keep their line breaks. When a response has a string
`text` field, expand **Full response** to see all its fields as JSON.

**Quick Open** (⌘K or Ctrl+K) searches the catalog and the current folder
or collection. Type `>` for all actions or `> tasks.` for one app.
Closing the picker preserves your draft. Navigating away discards it.

The console runs one action at a time per tab and never retries it
automatically. The latest submission stays in the sidebar as you navigate.

### HTTP routes

| Route | What it answers |
| --- | --- |
| `GET /` with `Accept: text/html` | opens the built-in interface at `/apps/home.ui/` |
| `POST /actions/<app>/<action>` | JSON lines: `{"update": ...}` for each update, then `{"answer": {data, error}}` |
| `GET /apps/` | a launcher: every app with a UI, by its manifest's name and icon |
| `GET /apps/<app>/<file>` | the app's UI as `epicenter build` last built it, from `.epicenter/ui/<app>/` |
| `GET /files/<path>` | a file in the home as it is, with range requests for video and audio, or a folder's list |
| `POST /mcp` or `POST /` | MCP, one tool per selected action, named `<app>_<action>` |
| `GET /actions/` | every app, action, description and input schema, and `startedAt`, when this serve started |
| `POST /serve/restart` | `{ "restarting": true }`, then serve restarts; or `{ "restarting": false, "problem" }` and serve keeps running: the check failed, a restart is under way, or this Bun has no `process.execve` |

Serve refuses a request Tailscale Funnel delivered, a `Host` that is not
loopback, an IP literal or `*.ts.net`, and an `Origin` on another host. A
program that throws on import leaves serve answering that one problem with
no apps. Each `apps` entry must be an imported `index.html`. Its folder must
be outside `data/` and cannot contain `data/`. Serve asks the same
of an app's build on every request for a page, so a build that has become a
link into the records answers 404.

Every page serve sends shares one origin, so a page is either trusted with
every action or with none. Only a UI page is trusted. Its scripts may come
only from its own address, `/apps/<app>/`, and a link in its build is
followed only while it stays there. Serve adds the `sandbox` policy to every
answer that names no policy of its own; the `/apps/` launcher's allows no
script. A UI never acts on its address alone: any website can send
the owner's browser to a UI's address, so a query or fragment chooses what
to show, never what to do.

An answer's error names whether the action ran: `NotStarted` (it never
began), `Threw` (it began and threw), `Unreachable` (the outcome is
unknown), or the action's own error. A request serve refuses, and a
serve that is not running, is `NotStarted`. Every call over the route and
MCP ends in one answer; a command that fails where it cannot tell whether
serve ran the action answers `Unreachable`. The command exits 0 for success, 2
for `NotStarted` and 1 otherwise.

### Build a UI

```txt
$ epicenter build tasks
tasks: built in 812 ms
```

`epicenter build` imports the program, as `serve check` does, and builds
each app's page with Vite, one app after another, or only the app it names.
Vite's root is the page's folder, so its `public/` is copied as it is and
everything else lands in `assets/` with hashed names. Every URL is relative,
since serve answers the app under `/apps/<app>/`. Vite reads the home's
`vite.config.ts` when there is one, so a home lists its plugins there, such
as Svelte's or Tailwind's; without one, plain HTML, CSS and TypeScript
build. Vite is the home's dependency: the command says so when the home's
`package.json` lacks it.

The build lands in a new folder beside `.epicenter/ui/<app>/` and replaces
it only when Vite succeeds. A page that does not build keeps the build it
had, the next app still builds, and the command prints Vite's error and
exits 1. Serve reads the build on each request, so a rebuild shows on the
next page load, with no restart. An app that names a page with no build yet
answers 404 with the command that builds it.

## A UI's client

The [Tasks example](../../README.md#one-app-every-way-to-call-it) can
use the same actions directly and through TanStack Query. The browser
client requires `@tanstack/query-core` and loads no Bun or Node code.

```ts
// apps/tasks/ui/main.ts
import { connect, mutation, query } from '@epicenter/core/browser';
import { createMutation, createQuery } from '@tanstack/svelte-query';
import type home from '../../../epicenter.ts';

const { tasks } = connect<typeof home>();
const list = createQuery(() => query(tasks.list));
const add = createMutation(() => mutation(tasks.add));
```

A direct call such as `await tasks.add({ title: 'Book flights' })` returns a
typed Result and skips cache invalidation. TanStack can refetch a query
automatically, so use `query` only for operations that are safe to repeat.
Run writes through `mutation` even when they return the updated record.
Both helpers send an `Err` to TanStack's error channel.
`tasks.list.key` is the prefix for invalidation. The full query key includes
the input, here `['tasks', 'list', [{}]]`. When the last observer leaves a
pending query, TanStack cancels the request.

Pass `{ signal }` as the second argument to a direct call to stop waiting.
The action's signal aborts and the caller receives `Unreachable`. For an action
that reports progress, pass `onUpdate` in those options or use
`mutation(action, { onUpdate, signal })`. Give overlapping calls their own
options if they need different listeners. A signal stays aborted once fired.

## Files

A file's link is its path in the home, so a UI shows one with:

```ts
import { fileUrl } from '@epicenter/core/browser';

// <video src={fileUrl(`data/pages/${id}.mp4`)} />
```

Only actions write. An app decides where its files go, how many a record has,
and what replacing or deleting one means.

### Markdown strings

Use `stringify` to create a file, `read` to inspect it and `change` to
edit the original text. All three run in a browser or under Bun.

```ts
import * as markdown from '@epicenter/core/markdown';

const base = markdown.stringify({ fields: { pinned: false }, body: 'Buy tea' });
const { fields, body } = markdown.read(base);
const next = markdown.change(base, { set: { pinned: true } });
const proposal = { base, next };
```

A proposal pairs the exact text you opened with the text you want.
Your app decides when to save it. Calling `change` leaves the file alone.

Front matter holds one `key: <JSON value>` per line. Use `removed: ['due']`
to delete a field, `set: { due: null }` to store JSON null, and `body: ''`
to clear the body. Omit the parts you want to keep.

A read reports lines with invalid JSON in `notJson`. If the front matter
itself is malformed, `readable` is false and `change` throws. Keep the
original text for repair. The existing `readMarkdown` export from
`@epicenter/core` uses the same reader.

### Conditional saves

Use a `Collection` from `@epicenter/core/records` to read and write records.
A key identifies a record. Edit a title by changing its value. There is no
rename operation. These methods return Wellcrafted results.

```ts
import { type Collection, reconcile } from '@epicenter/core/records';

async function pin(notes: Collection, key: string) {
  const { data: base, error: readError } = await notes.get(key);
  if (readError) throw Error(readError.name);
  if (base === null) return;
  const next = { ...base, fields: { ...base.fields, pinned: true } };
  const { error } = await notes.write(key, { base, next });
  if (!error) return;
  if (error.name !== 'Conflict') throw Error(error.name);

  // Return a suggestion for the caller to review.
  const { data: suggestion, error: conflict } = reconcile({ base, next }, error.current);
  return { base, next, current: error.current, suggestion, conflict };
}
```

- `get(key)` reads a Markdown value. Only null means missing. An empty
  file has empty fields and an empty body.
- `entries()` returns a complete snapshot. Each entry holds either
  `{ key, value }` or an `InvalidRecord` error with its key and reason.
  Keep unreadable files available for repair. A failed read cannot
  establish deletion.
- `write(key, { base, next })` takes the complete value you opened and the
  complete value you want. Use null for the base to create or for next to
  delete. Success confirms next. On `Conflict`, keep the draft and inspect
  `error.current`. On `Unconfirmed`, the change may have landed. Read
  again and keep unresolved work for review. Never retry blindly.

If your app allows a pin and body edit to coexist, call
`reconcile({ base, next }, error.current)` on conflict. It returns a new
conditional write or an error. Each top-level field and the body count
as separate units. Arrays and nested objects each stay together. Review
competing edits to one unit, competing creates and deletion during an
edit. Check app rules before submitting the result. Another write can
still arrive first.

Use `isMarkdown` from `@epicenter/core/markdown` to check the value shape
and field names. For file diagnostics use `read` and inspect `readable`
and `notJson`. An app decides which valid records fit its own schema.

#### Adapting an exact-text store

`collection(store)` wraps a `RecordCollection` supplied by the app. Its
`get` returns exact source or null, `entries` returns every key and source
pair, and `apply(key, { base, next })` atomically checks the exact text
and confirms or replaces it. The adapter rereads before applying so it
can preserve untouched lines. Place it beside the store to save a network
round trip. A store that holds structured values can implement
`Collection` directly. The existing `defineData` handles and action client
keep their own interfaces.

## Tests

A test rebinds the home's data to a temporary folder and calls the app
function with it, and a temporary folder when the app takes one:

```ts
const app = writing(defineData(tmp, data));
await app.actions.add({ body: 'hello' });
const mailApp = mail(defineData(tmp, data), join(tmp, 'mail'));
```

`defineData(tmp, data)` takes an earlier result as its spec and returns
the same type, with every key.

When you [adapt an app](../../docs/vision.md#design-for-an-owner-with-an-agent),
`epicenter serve check` tells you whether the program loads. It reads no
records. To verify a one-time migration, run it on a copy first. Compare
the ids and bodies before and after, check the fields you meant to change,
and account for every `Misfit` in `list()`. A count of successful reads
alone can hide a skipped file.

For an app with a live store, check [where edits count](../../docs/vision.md#where-edits-count)
before changing anything. The next export can overwrite edits to a snapshot.

Start with the result of the action itself. If an import promises to
account for every book, report skipped books in that result. A second
command would make every caller remember to run it.

An app can define a read-only `check` action for a question that spans
records. For example, a reading list can name a book that has since been
deleted. Both files could pass their field checks before deletion, and the
list still passes afterward. Have `epicenter reading check` name the list,
the field and the missing book id. Return an empty list when every reference
resolves. Keep repairs separate so the owner can decide whether to restore
the book or remove the reference.

## Scheduled actions

Pass a function directly to another app. Name a scheduled action by its
address in this home.

```ts
import { defineEpicenter } from '@epicenter/core';

const flights = createFlights(data);
export default defineEpicenter({
  actions: { flights, trips: trips({ search: flights.actions.search }) },
  schedules: {
    'morning-flights': { cron: '0 8 * * *', action: 'flights.daily' },
  },
});
```

The address determines the input type. Omit `input` when the action accepts
`{}`. Serve checks the address and input again at startup.

Export one program with `export default defineEpicenter({ actions, apps, schedules })`.
`epicenter serve` runs every declared schedule. Run it on one computer per
home. The listener binds to loopback. A local lock cannot prevent a second
computer from running a second copy. Stop the first before moving the home.

`epicenter serve check` and `epicenter build` load the same program without
starting timers. Open resources on first use so importing the program is safe.
For development, supply temporary records, credentials and external services.
If loading fails, the listing reports the problem and restart remains available.
Files and pages are unavailable until the program loads successfully.

Use Bun 1.4 or later for the cron parser's local-time behavior. Serve validates
the target, input and cron when it loads the home. An occurrence must be after
serve became ready, and its local minute must still be current when serve checks
the clock. A serve that finishes starting at 8:00 or later waits until tomorrow
for the example above.

Bare `epicenter` lists each schedule and its next occurrence. Serve calls
scheduled actions through the usual action runner. Nobody receives a
scheduled run's answer, so the runner's line on stderr is its only trace. After a restart the
clock considers future occurrences: an occurrence that falls inside a
restart is skipped, and a run a restart cuts is not run again. Apps own any
saved results.

## Not built yet

Each is designed when the first rebuilt app needs it. What the earlier
design taught each one must keep:

- **An app's `fetch`.** A handler for OAuth, a feed or a webhook must sit
  behind serve's guards, and must learn its public address without
  `epicenter.ts` passing it.

## Decisions

### The home

- **Compose actions and screens independently.** Normalize both maps in
  `defineEpicenter` so each consumer sees one registration per name.
  A matching key associates a screen with a group in the launcher. Only
  the explicit MCP list grants tools. Check schedule inputs against the
  inferred groups. Reject unknown options to catch misspelled policy keys.

- Serve binds each address to its callable and a copy of its schema at load.
  HTTP resolves addresses in that snapshot. MCP keeps the registered action
  behind each permitted tool, and schedules keep it with the original JSON.
  Schedule validation checks that JSON just as a call would. Schedules
  cannot carry file contents. Each run gets a fresh input.
- The browser reserves `then` on both app and action proxies so awaiting a
  client never invokes an action. Mount and serve reject those names.

- **The final app map names each action.** A function can appear under
  several addresses. A schedule names one explicitly. Serve resolves that
  address once, then retains the registration and serialized input.
  Declare each app once in one object literal. Spreading overlapping groups
  loses the earlier definition before Core can check it.

- **A home is one program: `epicenter.ts` opens the data once and passes it
  to every app, and serve imports that one module.** Records belong to the
  home, not to an app, so a file with no app or with two still has a place.
  Refused: records under each app; apps discovered from `apps/`; each app
  declaring the keys it writes and serve refusing two writers.
- **Only `epicenter.ts` identifies a local home.** Search up through the Git root
  without importing the program or reading package manifests. A nested
  package is often just part of the home. Give a separate project its own
  Git root or entry point. Use `--port` on the server and clients to override
  4747. The launcher passes `--no-env-file` so starting in a subfolder
  cannot select different secrets.
- **A hosted grant travels only to its fixed origin and only with an explicit
  profile.** A login must leave existing scripts pointed at their original
  home. Never attach a profile token to an arbitrary `--url` or follow a
  redirect with it. A short device grant works over SSH without copying a
  browser session or maintaining a refresh token.
- **A Bun script opens a profile once per grant.** Verify the expected
  account and app with the same credential used for every action. Reading
  the profile by name on each write could send the rest of a copy to a
  different account after logout and a new login. Keep mapping and conflict
  decisions in the calling script.
- **An explicit `--url` selects one running home for one command.** Listings,
  action calls and file checks use that origin and omit the local folder
  header. A client on another computer has no matching folder to verify.
  A saved default could silently direct a later local write elsewhere.
- **One program declares all work.** Serve runs every validated schedule.
  Check and build only inspect the declaration. A home with a machine-specific
  requirement checks it before exporting its program.

- **`.epicenter/` is the one folder Epicenter owns in a home. It is private
  and carries its own `.gitignore`. Builds of UIs live in `.epicenter/ui/`.**
  The name says whose it is, where `local/` did not, since every folder in a
  home is local. Other tools keep their own dot folders, so a leading dot
  alone does not mean Epicenter. A build is made again from the page, so it
  belongs to this computer, not to Git. Only build and serve need its path,
  so Core keeps it internal.
  Refused: `local/`; treating every dot name as Epicenter's; separate state,
  cache and secrets folders; state under `~/Library`, which a renamed home
  would orphan.
- **The home chooses paths for local state.** A login can serve two apps
  and outlive both names. A public helper keyed by app name would tie that
  choice to a convention Core never reads. Pass the paths each service uses
  from `epicenter.ts`, anchored at `import.meta.dir` so running a command
  elsewhere reaches the same files. Tests can pass temporary paths.
  Core reserves `ui/` for builds and `tmp/` for unfinished record writes.
- **No command makes a home or an app, or copies an app in or out, and the
  package ships no template.** Each happens once per owner, and the owner's
  agent already knows how; a command or a template is one more thing to
  keep true.
  Refused: `init`, `new` and `export`; a starter repository.

### Records

- **Front matter is `key: <JSON>` lines, each read on its own, and no YAML is
  read.** A write changes only the lines it names and keeps every other line
  byte for byte. A YAML reader gave values the file did not hold, and
  rewriting the block changed values.
  Refused: reading YAML and replacing only changed keys.
- **A record that does not fit is a `Misfit` naming each problem, and
  nothing rewrites or drops what this release cannot read.** Another
  program, a person or an agent may write the files, so the code must
  tolerate a repairable state rather than prevent it.
  Refused: preventing every inconsistent relationship; the fields that fit
  on the `Misfit`.
- **`patch` and `edit` take `null` to remove an optional field.** It is
  RFC 7396's merge patch, with no second concept for agents to learn.
  Refused: `--unset <field>`; an `unset` verb; `set` replacing the whole
  file.
- **Each thing is checked where it can change: code when serve loads it
  (at start, in `serve check`, and before a restart), records when they are
  read or written.** A sweep reads every record for a question the reads
  already answer.
  Refused: a command that sweeps every record; data problems in the listing.
- **Field constraints use JSON Schema names.** Check option keys at
  runtime too. A typo in JavaScript or a variable could silently leave
  a limit unenforced. Keep file byte limits in `maxBytes` for the transport.
- **Use `Type.Optional` for both new and reused fields.** A task title
  can be required on creation and optional on update. A second flag on
  each helper duplicated TypeBox's logic and could disagree with runtime
  validation when TypeScript widened the flag to a boolean.
- **Use the same field declarations for validation and display.**
  The `field` helpers build TypeBox schemas. A read checks a record against
  its schema. An action uses JSON Schema too, so the command and MCP show
  each field's description to the agent writing it, and TypeScript takes its
  types from it.
  A page can import `field` from `@epicenter/core/browser` to share a
  declaration with an app without importing server code. The page chooses
  which inputs to present. The server still checks every action call.
  The built-in form uses dates, fixed choices, types and existing upload
  metadata. Requiring `x-field` would duplicate information. An ordered
  list stays JSON because a multi-select could lose order or repetitions.
- **Browse only the readers a home declares.** A collection may be shared
  between apps. Its read-only list, chosen at registration, can show live
  records even when the Markdown files are old. Inferring the source from
  a folder would show stale data. Calling an action that happens to be
  named `list` could change it. Only the app's actions can change records
  from this interface.

### Actions

- **Every action's `run` returns one Wellcrafted Result, and serve's route,
  MCP and a page's plain call carry exactly `{ data, error }`. An action's
  input is one JSON Schema.** One shape means a business object with `data`
  and `error` keys is never ambiguous, and the error's name is what a caller
  recovers by. The command prints the data or the error, and a
  [query](#a-uis-client) unwraps the answer into TanStack's data and error.
  Refused: plain values beside Results; a `kind` field beside the error.
- **An action names each of its errors with fixed text, and an error's
  fields are JSON; any error may carry `next`, a command that helps.** A
  name that is any string turns every name a UI sees into `string`, so
  `defineAction` refuses it, and a `cause` that is an `Error` arrives as
  `{}`, so it stays inside the action. Epicenter names no refusal for an
  app: a check the input schema can make belongs there, and answers
  `NotStarted`.
  Refused: a ready-made `Refused` name (removed: a caller could not tell
  one refusal from another, and catch-alls hid crashes behind it); an
  `errors` list on each action (a UI already infers the names from
  `run`, and an agent reads the description).
- **An action call is a function call: serve keeps no run history, receipt
  or replay, only one line on stderr when a call ends (app, action, duration,
  and the error whole, or `null`; never the input or the result).** What must outlast a call goes in a file, and progress goes
  through `run`'s second argument. The line records that a call happened, so
  it is `info` whether or not the answer was an error, and a call that never
  began has one too. It is complete by itself because a scheduled run has no
  caller to hold the error. The shared runner catches failures during lookup,
  input checking and execution, so HTTP, MCP and schedules receive the same
  answer and log, including a getter that throws after loading. The error
  is whatever the action wrote or threw, so an action keeps private data off
  its errors.
  Refused: `async function*` and `yield`; an ambient `report()`; only the
  error's name and message on the line; a second line from the
  scheduler, which left each failed run as two partial records; fallback
  catches at each caller.
- **A caller leaving aborts `run`'s `signal` and stops nothing by itself.**
  A query passes TanStack's signal to fetch. A custom page reader can
  pass that signal to the action directly, keeping all pages under one
  query key. Serve combines the request
  signal with response cancellation. Either ends an unfinished upload
  before the action starts. Once running, the action decides how to react.
  A direct call without a signal gets its own so a listener left behind
  by an SDK can be collected with the call.
  A command interrupted after starting a send must not cancel it halfway,
  and a stream of changes must stop listening once its UI is gone.
  Refused: aborting every action when its caller leaves; a stream that ends
  on a timer, which repeats the UI's own reconnect deadline on the server.
- **A page imports one entry, `@epicenter/core/browser`, and its `connect`
  keys each action by its app's and its own name as defined; the UI chooses
  query or mutation where it uses one.** The client already holds both
  names, since it posts to them, so a UI never lists its actions again to
  get a cache key, and Go to Definition from `writing.add` lands on the
  action. A read that fills a local cache is safe to refetch if repeating
  it has no other effect. Use `query(action, input)`
  and `mutation(action)` in place of `action.query(input)` and
  `action.mutation`. Both are Wellcrafted's helpers for any function that
  carries its key, so a page writes an action and its own keyed functions
  the same way, taking both from this entry. `mutation` is Wellcrafted's
  unchanged; `query` adds an action's two rules below. Building options only when requested keeps a
  direct call from allocating unused mutation options. A mutation can bind a
  progress listener and signal while keeping its variables equal to the
  action input. A separate streaming mutation would give the same write
  two input shapes.
  A left-out input is sent as `{}`, so it is cached as `{}` too.
  A field that requires multipart (`Blob` or a list of files) is refused
  in a query key because distinct files would share the same JSON key.
  Refused: camelCase aliases for kebab-case names, a third spelling of
  each name; an action declaring itself a read or a write; building the
  TanStack options here, a second copy of what `wellcrafted/query` does
  for every keyed function; a separate
  `connectQueries` and `./query` entry for UIs without TanStack Query, and
  separate `./time` and `./action` entries.
- **Compare one complete value at a stable key.** Confirm when current
  equals next. Otherwise write only when current equals base. Compare JSON
  objects without regard to key order. Array order, missing versus null
  and the exact body matter. The Markdown adapter guards the final write
  with the exact text it just read. Invalid lines block structured edits
  so a save cannot silently erase them. Automatic merging could combine
  dependent edits such as completing a task and adding unfinished work.
  Only the app opts into reconciliation. A rename or another cross-key
  invariant needs stronger guarantees than a single conditional write.
- **The Markdown entry shares the record writer.** Browser editors can
  prepare a change without importing the Bun host. Editing the original
  source keeps other apps' fields, spacing and line endings intact.
  Serializing parsed fields on every edit would lose unrecognized lines
  and turn formatting differences into unrelated changes.
- **The library commits nothing. A record's `create`, `patch`, `edit` and
  `delete` write files and take no lock, and no command commits, stages or
  pushes.** Only the person or their agent knows why a change was made, and
  a commit per write could sweep in someone else's edit. Git is the owner's
  tool, and Epicenter does not rename its commands. A home's own action may
  run Git, by path, where a record would otherwise exist only on one
  computer with nobody there to commit it; that is the home's code and its
  decision, written in its README.
  Refused: the library committing per action; holding an app lock for a
  call; `checkpoint`; serve committing on a clock.
- **Epicenter exports no function for calling a model.** An action imports
  a model client and reads its key itself, or is passed a client
  `epicenter.ts` made, as it is passed a path, so one file shows which apps
  can reach which model.
  Refused: `model(name)` over connections in `.env` (built and withdrawn in
  #2702); a `models` app or LiteLLM beside serve.

### Running the home

- **Compose handlers inside one listener.** `serveApps`, `serveActions`,
  `serveFiles` and MCP share one loaded program. Keep request checks and
  response policies around the composition. The internal handlers assume
  those checks have run. Retain POST on the root for existing MCP clients.

- **Serve revalidates private files and built app files on each use.**
  A weak file metadata ETag works across encodings. A name alone cannot
  guarantee immutability. Gzip eligible files from 1 KiB up, keeping range
  responses byte exact. The owning route keeps sensitive responses no-store.
  One action can answer with a whole document, and an app should not compress
  its own answers. Each write is flushed, so an update still arrives live.
  Refused: compressing inside an action, which hides it from every other app;
  a binary route beside actions, a second way to call one.
- **Only an explicit field reads text from stdin.** A missing pipe or
  cancelled producer must never become an empty write. Use a JSON argument
  when an empty string is intentional. The calling script owns the
  producer’s exit status because the reader sees only the bytes.
- **Only multipart carries file bytes over HTTP.** The CLI takes one optional
  JSON object and a `--file` per upload so large files avoid argument limits.
  Read stdin once with a byte limit before posting so an endless pipe
  cannot grow memory indefinitely.
  Multipart keeps the bytes out of JSON and preserves type hints even when
  a form parser guesses from a filename. Serve checks the same declared
  fields on each path. Only declared lists may repeat. For actions with
  uploads, cap the incoming stream at the sum of the field budgets
  (16 MiB per unspecified budget), plus 1 MiB for fields and framing.
  JSON alone gets only the 1 MiB envelope on these actions. This bounds
  buffering even without Content-Length. Check actual sizes again after
  parsing. Accepting base64 in JSON required a second decoder and a larger
  request budget for the same files.
  Refused: a separate upload endpoint, which would need its own permissions,
  cleanup and reference lifetime.
- **The command exits 0 for success, 2 for `NotStarted` and 1 otherwise.**
  A script can retry what never started without guessing. Restart uses the
  same connection and HTTP status classification as every other command;
  it alone waits to reconnect after a cut connection.
  Refused: a separate refusal classification for restart.
- **One serve per home holds a SQLite write lock in
  `.epicenter/serve-lock.sqlite` from before app loading through exit.** The
  lock covers the home even if the configured port changes. It requires a
  local filesystem and a stable lock file while serve runs. Every CLI call
  asks that one process; it alone loads the apps.
  Refused: relying on the listening port alone to protect the home.
- **Serve imports the program once for each process image, and restarts
  only when asked.** `POST /serve/restart` replaces the process in place
  with `process.execve`, after stopping what it started, so a terminal,
  launchd and systemd behave the same and no supervisor is needed. Reloading
  unasked exposes half-written code to every caller, and only the agent
  making edits knows when they are complete. A Bun without `execve` answers
  that and keeps running.
  Refused: re-importing on each call; a file watcher or `bun --watch`; two
  serves with a switch-over, which the home's lock forbids; restart as an
  action, which lives in the program that failed to load.
- **The restart route's only check is that the program loads, and serve
  runs it.** A program that does not load is the one mistake that takes
  down every app, the chats that could fix it included; any other bug
  breaks only the action that changed. Serve spawns `epicenter serve check`
  with the executable, flags and environment it will `execve`, so the check
  cannot pass under a different Bun, and since serve checks, every caller
  the guards pass may restart. Typecheck and tests belong to committing.
  This is not the record sweep `epicenter check` was: it reads no record.
  Refused: a check in the command, which leaves the route an unchecked way
  in; a status route, while the listing's `startedAt` answers the one
  question a caller has.
- **A restart, and the check before it, run the home's
  `node_modules/.bin/epicenter`, and only a home without one runs the bin
  serve started with.** Bun puts the bin link's real path in `argv[1]`, the
  installed package's own folder, so reusing it ran the version serve first
  started with after every update, and checked a new program against that
  old library's rules.
  Refused: reusing `argv[1]`.
- **Serve may stop at any moment, and an app resumes from what is on
  disk.** A power cut, a crash or sleep already stops it, so a restart asks
  no permission of running work and cuts whatever is under way. A scheduled
  occurrence that falls inside a restart is skipped, and a scheduled run a
  restart cuts is not run again, as after a crash.
  Refused: refusing while work runs, call tracking and `--force`; marking a
  call "cut by restart"; catching up the gap.
- **Before it restarts, serve stops and reaps every process it started.**
  `execve` keeps children: one left running outlives every restart, and one
  that exits later stays `<defunct>`, since the new image never waits for
  it. Serve walks the process table by parent pid from a list made before
  any signal, since a child whose parent died lists pid 1; sends SIGTERM and
  waits about three seconds, so a `git commit` can release its lock; sends
  SIGKILL; and looks again, three rounds at most. What is still there is
  logged and left, as after a crash: a stuck process never decides whether
  serve restarts. A process is known by its pid and start time, so a pid
  the system gave to another process is not signalled.
  Refused: a signal to the process group, which serve does not always lead,
  so it would miss children or hit a terminal's other jobs.
- **Building the program beside a running serve writes nothing shared,
  starts no work and takes no lock.** The check imports `epicenter.ts` in a
  second process while serve runs, so anything an app does when the program
  is built happens twice. An app opens a store, starts a child or takes a
  lock on first use, inside an action. The check kills whatever its own
  process started before it exits, but that is a net, not permission: it
  cannot find a process that already detached from it, and serve's own
  import starts the same work for real.
- **Serve listens only on 127.0.0.1, takes no flags and signs no one in.**
  The owner's private network, such as Tailscale, brings other devices in.
  Refused: `--host` limited to loopback and Tailscale addresses; a token of
  serve's own.
- **The command writes no service job, and nothing restarts serve after a
  failure.** The owner keeps serve running; an action that throws already
  returns a failed answer, and a restart nobody asked for would hide the
  rest. Serve restarting itself when asked changes neither refusal.
  Refused: `epicenter service` or `epicenter serve install` with a
  LaunchAgent; a parent process that restarts serve, which rebuilds process
  supervision and adds signal forwarding and an exit-code protocol.
- **The home names each page in `apps`. `epicenter build` builds it with Vite
  into `.epicenter/ui/<app>/`, and serve answers `/apps/<app>/` from that
  build** (2026-12-10). A UI page may call every action, so trusting one
  is a grant, and a grant is written in the program, not inferred from where
  a folder sits. Only pages declared in `apps` get a UI address.
  Importing the page names it as code does, so a moved or misspelled page
  fails when the program loads. The library builds, so every home gets the
  same build with no script of its own. Vite builds because every SPA
  framework ships an official Vite plugin, so any screen, plain HTML,
  Svelte or React, meets one contract, and the home's `vite.config.ts`
  names its plugins. Loading always requires the home to check
  containment. Serve refuses a page whose folder holds the home's
  `data/` or sits in it, where attachments and agents' files land, whether
  the path is written that way or a link leads there; that covers the home
  itself. It judges the path the app names: it does not search `data/` for a
  link that leads into a page's folder. It asks when loading, where the
  owner hears of it, and asks the same of the build on each request, since a
  link can change while serve runs: that catches a link that stands, not one
  swapped in the instant of a request, which only someone who can already
  write `.epicenter/` could do. A link in a build is followed only while it
  stays inside.
  Refused: `ui` as the path of a built folder, with each home's own
  Bun.build script; plugins listed in `defineEpicenter`; plugins in
  bunfig's `[serve.static]`, which Bun.build ignores; serve building a page
  in-process when it is asked for, deferred because it would have to track
  every file a page imports to know when to build again; and, until
  2026-12-04, finding `apps/<app>/ui/dist/` by the app's name.
- **A UI page's scripts come only from its own address, and serve
  sandboxes responses by default** (2026-12-04). One origin serves UIs and files, so
  `script-src 'self'` would let a UI load a script from `/files/`; a chat UI
  that shows hostile Markdown is one injection away from that. The policy
  names `<host>/apps/<app>/`, which covers its chunks, its service worker and
  a preview built in a subfolder. Every answer without its own policy gets
  `sandbox`, so a route added later is powerless until it opts in.
  Refused: requiring `application/json` on calls, which the `Origin` guard
  already makes redundant (a form from another site carries its origin, and
  a sandboxed page carries `null`).
- **Resolve each console field once when opening an action.** The control
  and the submitted value use the same choices and upload limits. When
  every possible value can be listed, show one choice group. Required
  choices start unanswered. Optional choices start on Omit, which leaves
  the key out so the app decides what absence means. Clear sends `null`,
  No sends `false`, and an empty string stays an empty string. Keep the
  editor when any branch accepts freeform input.
- **One submission belongs to the open console tab.** The form sends its
  address and encoded body together. The mutation owns the request and its
  answer across navigation. Derive the sidebar status and the result panel
  from that mutation so they agree. Show progress and the answer only at
  the submitted address. A shared retry reminder can appear at any alias,
  even after another action replaces the last answer.
  Check the mutation cache at submission time
  because the button can receive a second click before it redraws. Release
  the body on dispatch so retaining the answer does not retain uploads.
  The console refreshes active folders and records after possible changes.
  Keep the catalog fixed for the page, since serve loads the program at startup.
- **The app supplies confirmation text.** The console shows the inputs
  captured when the person presses Review. Cancel or leave the form to
  discard them. Use a short verb for the final button. A warning can
  explain what an ID references, but only the app can check the saved
  content, permission or version. CLI, MCP and direct calls keep their own
  behavior. Report a received response without inferring delivery from a
  button label. A reply can still be held in an outbox.
- **Only `readOnly: true` skips the interruption warning.** An ordinary
  edit has no review step and can still leave a change behind. A lookup
  with `console.confirm` still asks before each run. Never retry automatically.
  After a lost reply or exception, remember the action until the person
  checks the outcome or reloads the page, even if another action runs.
  A refusal before the action starts needs no check. The reminder lives
  in this tab. The app owns recovery for its own errors and receipts.
- **Only the console groups actions.** Its catalog carries optional labels
  separately from the callable addresses. Resolve each address once when
  building the catalog links. Quick Open, the form, and the submission use
  that same action so a generated title or a shared identity cannot drift.
  Keep the draft and uploaded files out of the catalog.
  Registrations sharing a function keep the same callable.
  Use a shared definition’s first address for the interrupted-request
  reminder and to break ties between equally good search matches. Match
  before grouping so an app filter or bookmark opens and calls the
  requested address. Identical descriptions, schemas or labels can
  belong to actions with different state or providers.
- **The home browser searches the same links it displays.** One catalog
  gives each app, collection and action a stable address. The open folder or
  collection adds its own links. Apps, Data and Files have permanent
  links, even in a new home with no shared collections. Only built pages
  have launch links in the console. Every app has an action list so it can
  be used before its first build. Quick Open and app directories use the same
  matching rules. An app directory limits matches to that app before
  grouping shared actions. Only a complete address opens an action or
  record. An encoded slash in a record ID stays part of that ID.
  Key the page by its address and open the picker in a separate dialog
  so searching cannot replace a draft.
- **Apps owns the action directories.** A second directory listed the same
  apps. Keep existing action and app links and send the old `#/actions`
  bookmark to Apps. Quick Open searches commands across apps.
- **Render record links and answers as text.** Only turn relative file links
  into anchors. Resolve them against the record path and let Files check
  access. A record or result can contain arbitrary HTML. Display its words
  without interpreting that HTML, and keep the complete structured answer
  available beside any text excerpt.
- **The home browser uses the shared theme.** The shared sidebar, lists, dialog and
  form controls get their spacing and states from `@epicenter/ui/theme.css`.
  Only collection names go into browser storage for favorites. Each tab
  keeps its own directory filters in memory.
  Use Neutral in Home and the script-free launcher so the page, sidebar
  and controls share a palette as people move between them. The old slate
  and stone backgrounds gave each screen a different tint. Home strengthens
  input edges and focus rings for contrast against pages and cards.
  Rebuild the bundled browser with the same UI as the home.
- **Core ships the default UI under `/apps/home.ui/`.** A dot rules out
  collisions with app names. Only the package supplies its scripts. Its
  catalog, folder and collection responses stay sandboxed. Collection
  requests require the UI's custom header so a link or image alone cannot
  run a reader. Stream requests on the MCP address still receive 405. The interface
  displays data as text and calls actions through the same client as app
  pages. Putting scripts on the launcher would change its trust policy.
  Shipping the built bundle lets a home use it without installing Svelte
  or Vite.
- **`/apps/` is a launcher serve writes from the program, and installs as
  one web app** (2026-12-07). It links every app that names a `ui`, in the
  order `epicenter.ts` lists them, with the short name and first icon of
  the manifest its built `index.html` links, read on each request so a
  rebuilt icon shows without a restart; an app not built yet shows its
  name. A manifest or icon is used only inside that app's own build, by the
  same check as its pages. Its manifest's scope is
  `/apps/`, so moving between apps stays in one standalone window, and a
  phone shell needs only the home's address. The page has no script: its
  policy is `default-src 'none'` with images, inline styles and its
  manifest, so it is not sandboxed and still cannot call an action.
  Refused: a launcher app in each home, a second list of apps to keep in
  step; a JSON listing for a native app to draw, which moves the design out
  of the home; a sandboxed page: with no script it has nothing for a sandbox
  to stop, and its opaque origin puts installing it at risk.
- **A file's link is its path: `GET /files/<path>` is the one way to read
  one.** Any path an agent names opens on the owner's phone with nothing to
  compute, build or start. A name starting with a dot is hidden, which covers
  `.env`, `.git`, `.epicenter/` and `.tmp/`, and so is `node_modules`;
  `.agents` is shown. The rule holds for the path asked for and for where
  links lead. Serve returns the original bytes with range support. Apps
  render files or generate separate HTML previews. A Markdown URL with
  the retired `view` parameter returns 410 because a rendered essay could
  omit private notes present in the original. A page's scripts run in a
  sandbox that gives them no origin, so they cannot read a file, use browser
  storage or call an action. Another site that knows a file's address can load
  a script or style from it, so those hold nothing private.
  Refused: scripts only in one folder; a second port, whose pages could read
  every file; files at `/` itself, where `apps/` is both code and UIs; a
  list of hidden files to keep up to date.
- **Direct audio and video links block scripts and objects without a sandbox.**
  Chrome needs the media URL's origin. Keeping that origin with
  `sandbox allow-same-origin` breaks WebKit's built-in playback controls.
  The browser can play the original file without a separate viewer.
- **Nothing is uploaded to a path.** `PUT /data/<path>` had no callers. An app
  that takes a file does it in an action, which knows what the file is for.
  Refused: keeping the route, its saved copies and their folder for later.
- **Serve has one owner, so it checks only what stops a website in that
  owner's browser.** It keeps `Host`, `Origin`, the
  Funnel check, one path check that stays inside the served folder, the
  sandbox on `/files/` and what it hides, and, for a UI, the page its app
  names, its script policy, and links that stay in its build. Each stops a
  demonstrated attack.
  Refused: other file name rules; refusing links the owner made under
  `/files/`; a single body size cap across unrelated routes; `Sec-Fetch-Site`, which blocked links to the
  owner's own UIs.
- **Serve declares text as UTF-8.** Browsers may misread accented text and
  punctuation when the media type leaves the encoding implicit.
- **The home selects MCP tools by address.** Resolve each grant once at
  startup and use the same map for discovery and calls. This lets a home
  grant one alias of a shared function. Unknown or duplicate addresses and
  required uploads stop startup. Exclude optional uploads from both the
  listing and accepted arguments so a guessed field cannot bypass it.
  HTTP and the CLI keep the complete definition. Enforce requirements
  that apply to every caller in the operation itself.
- **MCP sends no instructions.** An agent learns each tool from its action's description. A home's `AGENTS.md`
  guides an agent working in the home's files, with steps an MCP client
  cannot take, such as `bun install`; an agent working there reads it
  itself.
  Refused: sending `AGENTS.md` as MCP instructions.

### Releases

Run these commands from the library root. Substitute `packages/ui` to
release UI independently.

1. Update the version and changelog together. Run `bun run --cwd packages/core release`.
   It prints a verified tarball path and SHA-256. To try local changes,
   this step also works before a merge.
2. Copy the file to a home's `vendor/` folder under a fresh name. Pin
   `@epicenter/core` to `./vendor/<filename>.tgz` in that home's dependencies.
   Install it there and exercise the affected apps (run `bun prune` in the home
   after restarting serve to clear old `.bun/` store entries).
3. From a clean checkout of the reviewed commit, run
   `bun run --cwd packages/core release --check /path/to/home`. It rebuilds
   that commit in a temporary directory and confirms the bytes match the home's
   pinned and installed archive (`vendor/`, `bun.lock`, and `node_modules`).
   This checks the file. The person trying it judges the result.
4. To publish, run `bun run --cwd packages/core release --publish /path/to/home`
   at the current upstream main commit. This repeats the comparison, publishes
   the matching archive to npm and checks npm’s SHA-512 before pushing the tag.
   If tagging fails, retry at the same commit while it is still current.
   An existing npm version with identical bytes skips the upload. If main
   moved, verify the published bytes and tag the original commit manually.

What changed in each version, and what a home must change to take it, is
in [CHANGELOG.md](CHANGELOG.md).

- **Both published packages, `@epicenter/core` and `@epicenter/ui`, export
  built `dist/` files, and `prepack` builds them first.** Core builds UI
  before bundling the console so a clean checkout has the same components
  and CSS as a workspace build. The archive check verifies the console HTML
  and the assets it references. Internal module imports use
  `.js`, so declarations work with ordinary strict TypeScript settings,
  including exact optional properties, without allowing `.ts` imports.
  Workspace consumers build first and use the same exports as a packed
  release. Tests run from source and no test output ships.
  Refused: exporting raw TypeScript and making every consumer configure
  source transpilation; packing stale build output.

- **A release that makes any Epicenter change something to keep working
  raises the middle number; every other release raises the last.** Before
  1.0 a version is `0.x.y`. A removed or renamed export, a changed action
  input or answer, a changed record format, a new serve address, or a newer
  Bun is `0.(x+1).0`. A fix, or an addition nothing yet uses, is `0.x.(y+1)`.
  In doubt, raise the middle number. A README change alone is no release.
  A home that asks for `^0.1.0` takes `0.1.x` and stops before `0.2.0`, so
  updating within its range never breaks it. `1.0.0` promises that only a
  new first number breaks; make it once other people build apps on
  Epicenter.
  Refused: starting at `0.0.1`, where every release may break and a range
  matches one version; carrying the unreleased `0.9.0`, which suggested an
  API close to finished.
- **Each package keeps a `CHANGELOG.md`, and a release adds its entry
  before the file is packed.** An entry lists what a home or app must change
  first, then what was added and changed, in the reader's terms rather than
  commit titles. The version and its entry change in the same pull request.
  Once published, the version is tagged `@epicenter/<package>@<version>` at
  the commit it was packed from, so two versions can be compared in Git.
  Refused: generating notes from commit messages, which describe the code
  rather than what a reader must do; GitHub releases as the only record,
  which a reader of the repository or npm does not see.
- **A release must reproduce the exact bytes a home ran.** Packing resolves
  `catalog:` versions. A fresh build from the reviewed commit excludes local
  edits and stale build output. The owner's home keeps
  the packed file in its `vendor/` folder to try a change before it is
  released, so the bytes on npm are the bytes that home already ran. npm
  never reuses a version: a broken release is fixed by the next one.
  Refused: publishing from the folder; a workflow that publishes on merge,
  before any home has run the change.
