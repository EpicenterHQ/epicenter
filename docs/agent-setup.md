# Set up Epicenter

You are a coding agent setting up Epicenter for the person you're working
with. Follow this page exactly. It is written for you, not for them.

An Epicenter is an ordinary Bun project: a folder with a `package.json`,
`@epicenter/core` as a dependency, and small apps in `apps/`. Each app is a
few TypeScript functions called actions. `bun run serve` runs them all, and
every action can be called as a command, as an MCP tool, or from the app's
page on a phone. Every record an app saves is one Markdown file in `data/`,
and Git keeps its history.

## Rules

- Touch nothing outside the Epicenter folder, except where step 5 and step 7
  say so.
- Run each command as written; from step 3 on, run it from the Epicenter
  folder. Where a command shows `<port>`, use the port from step 3.
- If a step fails, stop. Tell them what failed and what it printed, and give
  the step 9 report with every later step marked "not run".
- Never start serve in the background of your own shell; your shell may end
  with your turn. Step 5 says who keeps it running.
- Ask your questions in one message, then work without stopping until the
  report.

## 1. Ask first

Ask these together, with the default in brackets, and wait for the answers:

1. Where should your Epicenter live? [`~/Epicenter`]
2. What's one small thing you'd like to keep track of first? A reading log,
   a habit, places to eat? ["nothing yet" is fine; Tasks is included]
3. Should it start by itself when you log in? [yes]
4. Do you use Tailscale, so your phone can reach it? [skip if unsure]

## 2. Check the computer

```sh
uname -s
bun --version
git --version
git config user.name; git config user.email
```

- `uname` must print `Darwin` or `Linux`.
- If `bun --version` fails, ask them to install Bun and stop until they
  have: on macOS `brew install oven-sh/bun/bun`; on Linux
  `curl -fsSL https://bun.sh/install | bash`.
- If Git is missing, tell them how to install it and stop. If `user.name` or
  `user.email` is empty, ask for them and set them inside the folder after
  step 3.
- If the folder from question 1 exists and isn't empty, stop and ask.

## 3. Make the project

```sh
mkdir -p "$EPICENTER" && cd "$EPICENTER" && git init
```

Find a free port, starting at 4747. `lsof -nP -iTCP:4747 -sTCP:LISTEN`
printing nothing (exit status 1) means it is free; otherwise try 4748, and so
on.

Write these files, with `<port>` filled in.

`package.json`:

```json
{
  "name": "my-epicenter",
  "private": true,
  "type": "module",
  "epicenter": { "port": 4747 },
  "scripts": {
    "serve": "epicenter serve",
    "restart": "epicenter serve restart",
    "check": "epicenter serve check",
    "typecheck": "tsc",
    "epicenter": "epicenter"
  }
}
```

`tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ESNext",
    "module": "Preserve",
    "moduleResolution": "bundler",
    "allowImportingTsExtensions": true,
    "noEmit": true,
    "strict": true,
    "skipLibCheck": true,
    "types": ["bun"]
  },
  "include": ["epicenter.ts", "apps"]
}
```

`.gitignore`:

```txt
node_modules/
```

`AGENTS.md`, for every agent that works here later, you included:

````md
# This Epicenter

An Epicenter: apps in `apps/`, their records in `data/`, composed in
`epicenter.ts`. Read `node_modules/@epicenter/core/README.md` before
changing an app.

- Call an action: `bun run epicenter <app> <action> '<json>'`.
  `bun run epicenter` lists the apps; `bun run epicenter <app>` lists an
  app's actions.
- After changing code: `bun run typecheck`, then `bun run restart`. The
  restart refuses code that doesn't load and keeps the old version running.
- Records in `data/` are plain files; change them through their app's
  actions when it has one.
- `.epicenter/` is this computer's private state. Never commit it.

## Writing an app

Follow "Write an app" in `node_modules/@epicenter/core/README.md`. If that
section isn't there, read it at
https://github.com/EpicenterHQ/epicenter/tree/main/packages/core#write-an-app.
````

Then add the two Tasks files, exactly:

```ts
// epicenter.ts
import { defineData, defineEpicenter, field } from '@epicenter/core';
import { tasks } from './apps/tasks';

export const data = defineData(import.meta.dir, {
  tasks: { description: 'a to-do', fields: { done: field.boolean() } },
});
export type Data = typeof data;

export default defineEpicenter({ apps: { tasks: tasks(data) } });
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
        description: 'Every task, oldest first',
        input: {},
        run: async () =>
          Ok(partitionResults(await tasks.list()).oks.map((t) => t.data)),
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

## 4. Install and check

```sh
bun add @epicenter/core@0.3.0
bun add -d typescript @types/bun
bun run typecheck
bun run check
```

Both checks must pass.

## 5. Keep serve running

Serve needs something other than you to keep it running.

**If question 3 was yes**, make it a login item:

- macOS: write `~/Library/LaunchAgents/so.epicenter.serve.plist` running
  `bun run serve` (with `bun` as its full path from `command -v bun`) in
  `$EPICENTER`, with `RunAtLoad` and `KeepAlive` true and its output in
  `$EPICENTER/.epicenter/serve.log`. Load it with
  `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/so.epicenter.serve.plist`.
- Linux: write `~/.config/systemd/user/epicenter.service` the same way,
  then `systemctl --user enable --now epicenter`.

If you aren't allowed to, show them the file and the command, and ask them
to run it.

**If question 3 was no**, ask them to open a terminal, run this, and leave
it open:

```sh
cd "$EPICENTER" && bun run serve
```

Then run `bun run epicenter` every 5 seconds until it lists `tasks`. Until
serve is up it says `serve is not running`; that's expected. After 3
minutes, stop and ask what their terminal shows.

## 6. Their first app

If question 2 named something, write it as an app, following "Write an
app" in the package README, as the `AGENTS.md` you wrote says.
Then:

```sh
bun run typecheck
bun run restart
```

Fix whatever either names and run them again.

## 7. Connect yourself (optional)

You can already call every action with `bun run epicenter`, as `AGENTS.md`
says. To also call them as MCP tools from other folders, ask whether they
want that, then check for an existing server named `epicenter`
(`claude mcp get epicenter` or `codex mcp list`) and name this one
`epicenter-<folder name>` if one exists:

```sh
claude mcp add --scope user --transport http epicenter http://127.0.0.1:<port>/
codex mcp add epicenter --url http://127.0.0.1:<port>/
```

## 8. Check your work

1. `bun run epicenter` lists `tasks`, and the first app if you made one.
2. `bun run epicenter tasks add '{"title":"Try Epicenter"}'` answers with a
   `path`, and that file exists.
3. Each action of the first app works, and its file in `data/` changes as
   expected.
4. `curl -s http://127.0.0.1:<port>/actions/` lists every app.
5. If question 4 was yes: `tailscale status` shows this computer. Its phone
   address is `http://<its Tailscale name>:<port>/apps/`, which lists apps
   that have a page of their own; none do yet.

Delete the records the checks made, through the apps' actions or by
removing the files. Then commit:

```sh
git add -- package.json bun.lock tsconfig.json .gitignore AGENTS.md epicenter.ts apps
git commit -m "Set up Epicenter"
```

## 9. Report

Short. No files, diffs or command output.

- **Your Epicenter:** the folder, the port, and what keeps it running.
- **Apps:** each app and its actions, a phrase each.
- **Try it:** one command (`bun run epicenter …`, from the folder) and one
  sentence they can say to you.
- **On your phone:** the address, or how to add Tailscale later.
- **Checks:** one line each: pass, fail, or not run.
- **Next:** "Ask me to add another app any time."
