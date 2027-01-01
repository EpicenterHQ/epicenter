<div align="center">
  <a href="https://epicenter.so">
    <img width="96" src="logos/epicenter-icon-squircle.svg" alt="Epicenter logo">
  </a>
  <h1>Epicenter</h1>
  <p><strong>Your apps and data live together in one Git repository.</strong></p>
  <p>Developer preview · macOS/Linux · Bun</p>
  <p>
    <a href="https://github.com/EpicenterHQ/epicenter">
      <img alt="GitHub stars" src="https://img.shields.io/github/stars/EpicenterHQ/epicenter?style=flat-square" />
    </a>
    <a href="#license">
      <img alt="License: AGPL-3.0-or-later" src="https://img.shields.io/badge/license-AGPL--3.0--or--later-blue?style=flat-square" />
    </a>
    <a href="https://go.epicenter.so/discord">
      <img alt="Discord" src="https://img.shields.io/badge/Discord-Join%20us-5865F2?style=flat-square&logo=discord&logoColor=white" />
    </a>
  </p>
  <p>
    <a href="#one-app-every-way-to-call-it">Example</a> |
    <a href="#set-it-up">Set it up</a> |
    <a href="#how-it-works">How it works</a> |
    <a href="#status">Status</a> |
    <a href="docs/vision.md#who-can-read-your-files">Trust</a> |
    <a href="#repo-map">Repo map</a> |
    <a href="#development">Development</a> |
    <a href="#license">License</a>
  </p>
</div>

Build personal software in TypeScript. Start with the smallest piece you need:

- **[A notebook in your browser](packages/browser/README.md#run-the-notebook)**: write and reopen notes offline. Add Cloud sync when you want another device to read them.
- **[A script on your computer](packages/bun/README.md)**: edit a collaborative document, query SQLite, or read and write a directory of Markdown files.
- **[A private home for your apps](#set-it-up)**: put each app in its own folder and run them together with `epicenter serve`.

The browser and Bun libraries work without a server or account. Connecting to Cloud grants access to a chosen space, a model, or both. It does not start synchronization.

Start with a task list. Define an action to add a task, then call it from your terminal or a coding agent. A web page can call the same action from your phone.

> Looking for [Whispering](https://epicenter.so/whispering/)? The desktop dictation app for macOS, Windows, and Linux works without Epicenter.

---

## One app, every way to call it

Here is a whole to-do app: three actions over a folder of Markdown files.

```ts
// epicenter.ts
import { defineData, defineEpicenter, field } from '@epicenter/core';
import { tasks } from './apps/tasks';

export const data = defineData(import.meta.dir, {
  tasks: { description: 'a to-do', fields: { done: field.boolean() } },
});
export type Data = typeof data;

export default defineEpicenter({
  data,
  actions: { tasks: tasks(data) },
  mcp: ['tasks.add', 'tasks.list', 'tasks.done'],
});
```

```ts
// apps/tasks/index.ts
import { defineAction, field, Ok, partitionResults, timeId } from '@epicenter/core';
import type { Data } from '../../epicenter';

export function tasks({ tasks }: Data) {
  return {
    description: 'A to-do list',
    actions: {
      add: defineAction({
        description: 'Add a task',
        input: { title: field.text() },
        run: ({ title }) => tasks.create(timeId(), { done: false, body: title }),
      }),
      list: defineAction({
        readOnly: true,
        description: 'Every task, oldest first, or the first file that needs repair',
        input: {},
        run: async () => {
          const { oks, errs } = partitionResults(await tasks.list());
          return errs.at(0) ?? Ok(oks.map((t) => t.data));
        },
      }),
      done: defineAction({
        description: 'Tick a task, or untick it',
        input: { id: field.text(), done: field.boolean() },
        run: ({ id, done }) => tasks.patch(id, { done }),
      }),
    },
  };
}
```

Type it in a terminal:

```sh
$ epicenter tasks add '{"title":"Renew passport"}'
{
  "path": "data/tasks/2026-12-10T06-21-51-649Z-x2u78mud.md",
  "id": "2026-12-10T06-21-51-649Z-x2u78mud",
  "done": false,
  "body": "Renew passport"
}
```

The `mcp` list makes `tasks_add`, `tasks_list` and `tasks_done` available to
connected agents. Omit it to keep all three off MCP. Here’s a call from
Claude Code or Codex.

```txt
tasks_add {"title":"Email the landlord"}
→ {"data":{"path":"data/tasks/2026-12-10T06-21-51-661Z-zo9cvlme.md","id":"2026-12-10T06-21-51-661Z-zo9cvlme","done":false,"body":"Email the landlord"},"error":null}
```

Call it from your app's own page, typed end to end:

```ts
// apps/tasks/ui/main.ts
import { connect } from '@epicenter/core/browser';
import type home from '../../../epicenter.ts';

const { tasks } = connect<typeof home>();

const added = await tasks.add({ title: 'Book flights to Tokyo' });
if (added.error) throw added.error;

const all = await tasks.list({});
if (all.error) throw all.error;
console.log(all.data.map((t) => t.body));
// [ "Renew passport", "Email the landlord", "Book flights to Tokyo" ]

await tasks.done({ id: added.data.id, done: true });
```

Each task is one file, whoever added it:

```md
<!-- data/tasks/2026-12-10T06-22-56-027Z-35gikov9.md -->
---
done: true
---
Book flights to Tokyo
```

There's no separate API for agents: Claude Code and Codex call the same
actions your page does.

## Set it up

Start with the app you want. Paste this into Claude Code or Codex on your Mac
or Linux computer (or swap "task list" for any app you want to build).

> Set up an Epicenter on this computer using `@epicenter/core` and its README
> (`node_modules/@epicenter/core/README.md`, especially "Write an app").
> If I already have an Epicenter, check what’s there and extend it without
> replacing my apps or records. If I don’t, start in a new empty private folder
> that is not inside another Git repository. Ask before installing anything.
> Build me a task list using the installed Core API, check it
> with `tsc --noEmit` and `epicenter serve check`, add a sample task, mark it
> done, read it back, and show me its Markdown file. Write a short `AGENTS.md`
> pointing future sessions at `@epicenter/core`’s README, and give me the
> command to run `epicenter serve` and add my next task.

### Try it by hand

You need [Bun](https://bun.sh) for this example. You can run it without
Git, a GitHub account, or an MCP connection. In an empty private folder (not
inside another Git repository), create `package.json`:

```json
{"private": true, "type": "module"}
```

<!-- doc-path-check: ignore-next-line -->
Save the two files above as `epicenter.ts` and `apps/tasks/index.ts`.
[Install Core from this checkout](packages/core/starter/README.md#install-core)
to match the example. Then start your Epicenter in the private folder.
If 4747 is busy, pass `--port 5180` before each command.

```sh
bun x --no-install epicenter serve check
bun x --no-install epicenter serve
```

From a second terminal in the same folder, add a task:

```sh
bun x --no-install epicenter tasks add '{"title":"Renew passport"}'
bun x --no-install epicenter tasks list
ls data/tasks
```

Open the file named in the result. Stop the server with Control-C and
start it again. The same task should appear when you run `tasks list`.

For a single-file example, see the
[one-file reading list](packages/core/starter/README.md).

### Keep your work

For local history, ignore `node_modules/`, `.epicenter/` and secrets, then
run `git init` and commit the files you want to keep. A remote is optional.
Before you depend on the app, choose a
[backup you can restore](docs/vision.md#where-edits-count).

### Connect an agent

An agent with a shell can use the same commands you just ran. To call the
actions over MCP instead, choose the command for your agent.

```sh
claude mcp add --transport http epicenter http://127.0.0.1:4747/
codex mcp add epicenter --url http://127.0.0.1:4747/
```

When you change the code, `bun x --no-install epicenter serve restart` checks
it and restarts. For the command, MCP, and the routes serve answers, see
[the command and serve](packages/core/README.md#the-command-and-serve).

To change the example, give a coding agent access to the project files
and try this prompt.

> Add a way to list only unfinished tasks. Keep the existing list action
> working as it does today. Test both lists with one open task and one
> completed task in a temporary folder. Show me the new command and the
> test results.

[Design for an owner with an agent](docs/vision.md#design-for-an-owner-with-an-agent)
explains when a prompt is enough and when to add an action.

## How it works

`~/Epicenter` is your Epicenter, on a computer you control and keep on. The
apps run as one program. The root `epicenter.ts` declares the
file-backed records and composes the apps, whose code lives in `apps/`. See
[where edits count](docs/vision.md#where-edits-count) for live records, exports,
and backups.

[Your Epicenter](packages/core/README.md#a-home) shows the files and a complete app:
one `epicenter.ts` that declares the records, and one function per app that
returns its actions.

`epicenter serve` loads your program once. The `epicenter` command sends
each call to that process. After changing code, run `epicenter serve restart`
to check and reload it.

`epicenter serve` offers all actions over HTTP and selected actions over MCP. Your
private network, such as Tailscale, brings your other devices in. Your
Epicenter can [schedule action calls](packages/core/README.md#scheduled-actions)
while `serve` is running.

An app is code in your Epicenter. Software that works without one is a
program, such as Whispering, or a service, such as Gmail or Todoist. An app
can work with their data through actions.

[The vision](docs/vision.md) | [What your Epicenter imports, and the `epicenter` command](packages/core/README.md)

## Status

The CLI developer preview is one package, `@epicenter/core`, which your Epicenter
depends on: an Epicenter is one Bun workspace, and its `package.json` names the
version it runs. Each app is ordinary editable source.
`serve` is one process; keep it running as you would any program.

The author's apps (including Capture, Mail, Messages, Notes, Tasks,
and Zhongwen) run in their own Epicenter, outside this runtime repository.

Whispering runs as a desktop app and needs no Epicenter.

Anyone who can reach your Epicenter's computer can do everything in it.
[Who can read your files](docs/vision.md#who-can-read-your-files) says what
that means for teams, rented computers, and backups.

## Repo map

### Apps

Applications under `apps/` are programs that work without an Epicenter.

| App | What it is |
| --- | --- |
| [Whispering](apps/whispering) | Dictation: press a shortcut, speak, and get the text. A desktop app that transcribes on your computer or uses a server you choose. Recordings, transcripts, and settings are plain files. |
| [Landing](apps/landing) | The website at epicenter.so. |

### Packages

| Package | What it is |
| --- | --- |
| [`@epicenter/core`](packages/core) | What your Epicenter's `epicenter.ts` imports (`defineData`, `defineAction`, `defineEpicenter`, fields), the client an app's UI calls actions with, and the `epicenter` command, which serves a home's actions to the command line, MCP and UIs ([its README](packages/core/README.md)). Your Epicenter depends on it and runs it with Bun. For history, keep the whole project in one private Git repository. On npm as `@epicenter/core`. |
| [`@epicenter/ui`](packages/ui) | The buttons, text boxes, lists and other parts an app's page is built from, with a shared theme, for Svelte 5 and Tailwind 4 ([its README](packages/ui/README.md)). On npm as `@epicenter/ui`. |

Whispering's own packages are under
[apps/whispering/packages/](apps/whispering/packages).

## Architecture

```txt
~/Epicenter                    your Epicenter, on your computer
  package.json                 dependencies and scripts
  epicenter.ts                 the program: data keys, and the apps composed from them
  AGENTS.md                    instructions for agents working in the folder
  apps/<app>/                  an app's code: a function of your Epicenter's data
  data/<key>/<id>.md           your app’s Markdown records
  .epicenter/                  this computer's caches, sign-ins and app state, ignored by Git

packages/core                   what epicenter.ts imports
packages/core/src/command       epicenter: serve, MCP, and calls to serve
```

[The vision](docs/vision.md)

## Development

See [Contributing](CONTRIBUTING.md) for setup, dev servers and local checks.
[CI and releases](.github/workflows/README.md) explains what runs on a PR,
what deploys from `main` and how to publish each product.

## Design notes

Each area's rules live in a `## Decisions` section of its README, beside the code they govern. [docs/history.md](docs/history.md) logs what Epicenter tried, kept, and turned down, and why. The old decision records are in the `adr-archive` Git tag. Specs in [specs/](specs) are in-flight design scaffolding rather than current truth. Start with [the vision](docs/vision.md).

## Decisions

- **Formatting and linting live in root `bunfig.toml` via Bun's built-in tools.**
  `bun fmt` covers TS, JS, CSS, JSON, HTML and Svelte (with import, Tailwind and
  `package.json` sorting), and `bun lint` enforces the shared JS/TS rules plus
  `no-console` in library source. CSS and `.svelte` component scripts are not
  linted by `bun lint` (`svelte-check` covers components). Refused: keeping a
  second formatter/linter solely for CSS lint rules.
- **Knip uses its built-in TypeScript, test discovery and project defaults.**
  Its plugins handle SvelteKit configs and Bun tests. The root
  keeps explicit script entry points, since those are commands rather than
  imports. Refused: disabling the TypeScript plugin and repeating the test and
  root project globs, which can drift from the common discovery path.

## Contributing

Contributions are welcome. Good entry points are docs, the `epicenter` command, Svelte interfaces, Whispering, and small changes that make the repo easier to understand.

[Read the Contributing Guide](CONTRIBUTING.md)

Contributors coordinate in [Discord](https://go.epicenter.so/discord).

## License

Epicenter is free and open source under the
[AGPL](LICENSE). Feel free to use it, change it, and run it
for yourself however you like. Our only ask is that if you share it with
others, whether you give it away, sell it, or run a changed version as a
service for them, you must share your source under the same license, so your improvements can come
back to the community.

If you or your team want a hand setting it up or building your apps, I plan to
offer paid support. I started Epicenter as a hobbyist building software for
myself, and support is how I plan to keep it free for everyone doing the same.

Copyright 2023-2026 Braden Wong.

---

<p align="center">
  <strong>Contact:</strong> <a href="mailto:github@bradenwong.com">github@bradenwong.com</a> | <a href="https://go.epicenter.so/discord">Discord</a> | <a href="https://twitter.com/braden_wong_">@braden_wong_</a>
</p>

<p align="center">
  <sub>Your data outlives the app that wrote it. Open source, on a computer you control, built on plain files, with its history in Git.</sub>
</p>
