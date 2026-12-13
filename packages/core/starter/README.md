# A reading list you can change

Copy just `epicenter.ts` to an empty folder in a private Git repository.
From that folder, use Bun 1.4 or later and install a build of Core that
supports entry point discovery. From a library checkout, run `bun pm pack`
in the Core package and pass the resulting archive to `bun add` in your
project. Keep the dependency and lockfile with your project.

## Run it

```sh
bun x --no-install epicenter serve check
bun x --no-install epicenter serve
```

In another terminal in this folder, try these commands.

```sh
bun x --no-install epicenter books add '{"title":"Middlemarch"}'
bun x --no-install epicenter books list
```

Look in `data/books/`. Each book is a Markdown file. Keep the records you
care about in your private repository. Ignore `.epicenter/`, which holds
local state. If port 4747 is busy, use the same override in every command,
for example `bun x --no-install epicenter --port 5180 serve`.

## Change it with a coding agent

Start with the example in `epicenter.ts`. A collection is a folder. Its key
names the folder and its fields describe each file's front matter. An action
accepts one JSON object and returns a result. Use `patch(id, change)` to
change a record and return its result so a missing file remains visible.

For a UI, import the app's `./ui/index.html` as `page` and put `ui: page`
beside its actions. Install Vite in this project and run
`bun x --no-install epicenter build`. Serve answers that app at
`/apps/<app>/`. Call an action by posting JSON to
`/actions/<app>/<action>`. Each response line contains an update or a final
`answer` with `data` and `error`. A TypeScript UI can use
`connect<typeof home>()` from `@epicenter/core/browser` with a type-only
import of the default export of `epicenter.ts`.

Schedule an existing action by adding a sibling to `apps` in
`defineEpicenter`. Use a meaningful name and a real action.

```ts
schedules: {
  'morning-count': { cron: '0 8 * * *', action: ['books', 'count'], input: {} },
},
```

The example needs a count action before that schedule will validate.
`serve check` validates every schedule without starting it. On a fresh
project, `serve` leaves schedules off. Use `serve --host` only on the one
machine that should run them. Anyone using the local server can still call
actions directly. Check any required permissions inside the action.

Test in a disposable folder with a free local port. Verify a write by
reading it back, check a failure case and stop any process you started.
Tell the owner which files changed and which command or page to try.

## A prompt to try

> Let me finish a book from a simple screen, see the books I still need
> to read, and write the remaining count into a daily record at 8 each
> morning. I still want the original list to work.

For a daily count, add a collection with a `remaining` field declared as
`field.integer({ min: 0 })`. Import `localDay` from `@epicenter/core`.
After reading the books and checking for errors, an action can return
`data.daily.edit(localDay(), () => Ok({ remaining }))`. The first call
creates today's record. A second call updates it. If one book is unreadable,
return the error before writing so the last good count survives. With
`connect`, check `result.error` before reading `result.data`.
