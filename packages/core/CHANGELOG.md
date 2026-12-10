# Changelog

Each version of `@epicenter/core` on npm, newest first. A version that makes
an Epicenter change something to keep working raises the middle number; those
changes are listed first, under **Changes you must make**. Each version is
tagged `@epicenter/core@<version>` at the commit it was packed from.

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
