# A reading list you can change

Copy [epicenter.ts](epicenter.ts) into an empty private folder outside
other Git repositories. This example uses Bun 1.4 or later.

## Install Core

Use the Core API in this checkout.
From the repository root, build a local package without publishing it.

```sh
bun install --frozen-lockfile
bun run --cwd packages/core release
```

In your private folder, replace `/path/to/core.tgz` with the archive path
printed by the build.

```sh
mkdir -p vendor
cp /path/to/core.tgz vendor/core.tgz
bun add ./vendor/core.tgz
```

## Try the reading list

```sh
bun x --no-install epicenter serve check
bun x --no-install epicenter serve
```

Open [Epicenter](http://127.0.0.1:4747/). In **Quick Open**, type
`> books.add`, choose the action, enter a title and press **Add**.
Open **Data** and choose **Books**, then open the record. **Open file** shows
its Markdown. The reading list needs no frontend build.

You can also use the same actions in another terminal in this folder:

```sh
bun x --no-install epicenter books add '{"title":"Middlemarch"}'
bun x --no-install epicenter books list
```

Look in `data/books/`. Each book is a Markdown file. No `package.json` marker,
Git repository, or account is needed to try it. If port 4747 is busy, pass
`--port` before any command, for example
`bun x --no-install epicenter --port 5180 serve`.

If you keep the project, commit `package.json`, `bun.lock`, `epicenter.ts`,
`vendor/core.tgz` and `data/`, and ignore `node_modules/` and `.epicenter/`.

## Change it with a coding agent

See [Write an app](../README.md#write-an-app) in `@epicenter/core` for fields,
record handles, UIs, schedules, and verification.

## A prompt to try

> Let me finish a book from a simple screen, see the books I still need
> to read, and write the remaining count into a daily record at 8 each
> morning. I still want the original list to work.
