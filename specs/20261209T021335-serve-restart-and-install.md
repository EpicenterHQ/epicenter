# Serve restarts itself safely and installs its own job

**Date**: 2026-12-09
**Status**: Draft
**Owner**: Braden

## One sentence

`epicenter serve` gains three subcommands, `restart`, `install` and `uninstall`, so a home's serve is restarted through a check that cannot take every app down, and is kept running by a job Epicenter writes from the home.

## How to read this spec

```txt
Read first:
  Overview
  Motivation
  Target shape
  Implementation plan
  Success criteria

Read if changing the design:
  What this reverses
  Design decisions
  Rejected alternatives
  Edge cases

Decide before building:
  Open questions
```

## Overview

`epicenter serve restart` checks that the home's `epicenter.ts` loads, asks the running serve to exit, and waits for the supervisor to bring up a fresh one. `epicenter serve install` writes the supervisor job (a launchd agent on macOS) from the home's folder, and `epicenter serve uninstall` removes it. Both decisions are settled; this spec fills in the details.

## Motivation

### Current state

`runCommand` in `packages/core/src/command/cli.ts` treats `serve` as the one first word that is not an app's name, and refuses anything after it:

```ts
if (app === 'serve') {
	if (action !== undefined) return usage('Usage: epicenter serve');
	...
	return serveHome(home);
}
```

Serve (`packages/core/src/command/serve.ts`) takes the home's lock, binds `127.0.0.1:<port>`, then imports `epicenter.ts` once. `loadProgram` never throws: a broken import leaves serve up with no apps and one `problem`. On SIGINT or SIGTERM serve stops its schedules, force-stops the server and exits 0.

Braden's serve runs under a launchd agent he wrote by hand, `~/Library/LaunchAgents/com.epicenter.serve.epicenter-2ba180b9.plist`:

```txt
Label              com.epicenter.serve.epicenter-2ba180b9
ProgramArguments   /Users/braden/.bun/bin/bun --no-install
                   /Users/braden/Epicenter/node_modules/.bin/epicenter serve
WorkingDirectory   /Users/braden/Epicenter
Environment        PATH=<the shell's PATH when it was written>
Stdout and stderr  ~/Library/Logs/Epicenter/com.epicenter.serve.epicenter-2ba180b9.log
RunAtLoad, KeepAlive   true
```

`launchctl print` on that job shows `exit timeout = 5` and `minimum runtime = 10`.

This creates problems:

1. **A restart can take down every app, including the chats.** Nothing checks the program before serve exits. One broken import leaves a serve that answers only its problem. The chat apps (Claude, Codex, Antigravity) run inside serve, so the agents that could fix the import are gone too.
2. **The safe restart is a ritual in the home's AGENTS.md.** It says to run the typecheck, the tests and `bun -e "await import('./epicenter.ts')"` first, and never to restart from a chat. An agent that skips a step, or restarts from a chat, cuts other chats with no warning.
3. **Nobody can see what a restart would cut.** A chat turn keeps running after the action that started it has answered, so serve has no record of it.
4. **The job is hand-written and tied to one Mac.** A new machine means copying a plist and editing paths. Agents have also started serve with `launchctl submit`, which leaves a job with no file on disk that nobody could find.

### Desired state

```txt
epicenter serve              run the home (unchanged)
epicenter serve check        say whether epicenter.ts loads, without touching serve
epicenter serve restart      check, ask serve to exit, wait for the new one, report
epicenter serve install      write and load this home's job
epicenter serve uninstall    unload and delete this home's job
```

An agent in any chat restarts serve with one command. A new machine needs `bun install` and `epicenter serve install`.

## What this reverses

This spec undoes three written positions. Change all three in the same pull request as the code.

| Where | What it says today | Why it no longer holds |
| --- | --- | --- |
| `packages/core/README.md`, Decisions | "The command writes no service job and restarts nothing." Refused: `epicenter service` with a LaunchAgent. | The reason given was that an automatic restart hides a failed action. That reason is about restarting on failure. This restart is asked for by a person or agent after changing code. |
| `docs/vision.md` | "Keeping `serve` running is your job (a terminal, launchd or systemd); Epicenter writes no service job." | A terminal still works. The job is now one command instead of a hand-written file. |
| `docs/history.md`, 2026-11-17 | `epicenter service install` was dropped because Linux and Windows each needed a writer, and "the Mac app already registered its own job". | The Mac app (history, 2026-11-10) is still only proposed, and until it exists a home has no blessed way to stay running: stray `launchctl submit` jobs appeared, and the chats now run inside serve, so restarts are frequent and risky. This spec avoids the old cost by building macOS only and leaving a seam for Linux. It does not compete with the app; see "A Mac app". |

The old command also had `service restart`, which ran `launchctl kickstart -k`. That is refused again here; see Rejected alternatives.

## Research findings

### What serve knows about running work

Serve sees each action call from start to answer (`callAction` in `run.ts`), and each scheduled run goes through the same function. It does not see a chat turn. In the home's Claude app, the `reply` action hands the message to a live Agent SDK process and answers at once; the turn then runs in that process, held in a `Map` inside the app's runner (`apps/claude/lib/runner.ts` in the home).

**Implication**: counting calls in flight is not enough. An app must be able to tell serve about work that outlives a call.

### What happens to the caller when serve exits

A chat's agent runs `epicenter serve restart` in a shell that is a descendant of serve: serve, then the agent's process, then the shell, then the command. When a launchd job's main process exits, launchd kills what is left in its process group. So a restart run from a chat will usually kill the command before it can report.

**Implication**: the check must finish before serve is asked to exit, and the design must not depend on the command surviving. After **Continue**, the agent runs bare `epicenter`, which already prints the home, the version and the problem. This is not verified on the live job; verify it in a scratch home.

### Which requests a browser can send

The existing guards (`guard` in `serve.ts`) refuse Funnel, a `Host` that is not loopback, an IP or `*.ts.net`, and an `Origin` that is not the same host. A page served from an app's UI folder passes all three, by design: it may call every action. A device on the tailnet passes too, through `tailscale serve`.

**Implication**: the exit request needs guards of its own. A browser sends `Origin` on every POST, including a same-origin one, so "no `Origin` at all" separates a program from a page.

### The label on today's job

`2ba180b9` is the first 8 hex characters of the SHA-256 of `/Users/braden/Epicenter` (checked with `shasum -a 256`). `epicenter` is the folder's name in lower case. This is the scheme the removed `epicenter service` used (`git show 5a0ad0d833`), which is where the hand-written file's name came from.

## Design decisions

| Decision | Class | Choice | Rationale |
| --- | --- | --- | --- |
| Where the subcommands live | 2 coherence | Under `serve` | `serve` is the only first word the command takes from the app namespace. A new first word, such as `service`, would take a name an app could use. |
| How a restart happens | 2 coherence | Serve exits; the supervisor starts a new process | One process imports the program once. A new process is the only clean reload. |
| What the check runs | 3 taste | `loadProgram` in a throwaway process, and nothing else | See "The check" below. |
| Whether the check is its own command | 3 taste | Yes, `epicenter serve check` | Restart needs it as a child process anyway, and it replaces the `bun -e "await import(...)"` line agents type today. |
| How the command asks serve to exit | 2 coherence | `POST /serve/exit` on loopback | Works the same under launchd, systemd or any supervisor, and lets serve refuse when work is running. |
| Who may send the exit request | 2 coherence | A program on this computer that names the home. No page, no other device. | The route skips the check, so only the command, which runs the check, should reach it. See "Guards". |
| A token for the exit request | 2 coherence | None | Serve signs no one in (README decision). Any local program can already run every action, including ones that delete records. A token here would guard the smaller door. |
| How serve knows work is running | 3 taste | It counts calls and scheduled runs itself; an app reports longer work through an optional `busy` | See "Running work". |
| How the calling chat is left out | 3 taste | `EPICENTER_CALLER` in the agent's environment | See "Running work" and Open question 2. |
| Drain | 1 evidence | None. Serve answers the request, then exits the way SIGTERM does. | `launchctl print` shows `exit timeout = 5`. A drain shorter than a chat turn saves nothing. |
| A flag on `serve restart` | 3 taste | `--force`, accepted only there | The command refuses every flag today, and the README says serve takes none. `--force` is the word people expect, and it is on `restart`, not on serve. |
| What `--force` skips | 2 coherence | The running-work refusal only | A program that does not load is never worth restarting into. |
| How serve knows it is supervised | 3 taste | The job sets `EPICENTER_SERVE_JOB=<label>` | Portable to systemd. Children inherit it, which also tells `install` and `uninstall` they are running inside serve. |
| Restart when serve is not supervised | 2 coherence | Refuse | Serve would exit and stay down. |
| The label | 3 taste | Keep `com.epicenter.serve.<folder-name>-<8 hex of sha256(home path)>` | Any command in the home can work it out with no stored state, two homes get two jobs, the name is readable in `launchctl list`, and install replaces today's job in place. |
| Install when a job for this home exists | 3 taste | Replace it | The file is generated wholly from the home, so nothing hand-made is lost. Refuse only where replacing would strand serve; see "Install". |
| Linux | Deferred | A seam and a clear refusal | Braden has no Linux machine, and the last attempt was dropped over untested writers. Brought back by the first real Linux home. |
| Windows | 2 coherence | Not supported natively. Run the home in WSL2, which is Linux. | |
| Commit today's plist in the interim | 3 taste | No | It holds one Mac's paths and PATH, and it derives wholly from the home's folder. This spec records its shape above, and `install` regenerates it. |
| Restart from a UI or a phone | Deferred | Not now | It would mean serve runs the check itself. Brought back by wanting a restart button. |

### The check

`epicenter serve check` starts a throwaway Bun process in the home's folder (so Bun reads the same `.env`), runs `loadProgram`, prints the problem or a one-line summary, and exits with `process.exit`, since an app may leave a timer running. It uses `loadProgram`, not a bare import, so it also catches what serve refuses after the import: a bad app name, an input schema that does not compile, a `ui` folder that holds records.

Restart does not run the home's typecheck or tests:

- They are the home's scripts, with names core does not own.
- They take minutes, and a restart is frequent.
- The home is a shared checkout. They fail on another session's unfinished work, which would block a restart that was safe, and teach everyone to skip the check.
- They do not guard what a restart alone puts at risk. The one failure that takes down every app is a program that does not load, and the check covers exactly that.

Typecheck and tests stay the job of whoever changed the code, before they commit. Open question 1 covers a home that wants more.

This does not bring back the `epicenter check` the core README refuses. That was a sweep reading every record. The README's rule is "code when serve starts, records when they are read or written", and `serve check` is the start-up check on code, run before the start instead of after it. It reads no record.

### Running work

Serve refuses to exit while work is running, and says what it is. Two sources:

1. **Calls and scheduled runs.** Serve keeps the set of calls between start and answer: app, action, when it started. `callAction` is the one place every call passes through.
2. **Work that outlives a call.** An app may return `busy`, beside `description`, `actions` and `ui`:

```ts
type Busy = {
	/** Stable for as long as the work runs, such as a chat's id. */
	id: string;
	/** What a person would call it: "Fix mail sync, working for 4 minutes". */
	what: string;
};

type App = {
	description: string;
	actions: Record<string, Action>;
	ui?: string;
	/** Work a restart would cut that no call in flight shows. Serve asks when a restart is requested. */
	busy?: () => readonly Busy[];
};
```

Serve asks each app at the moment of the request, so there is no registry to keep in step. A `busy` that throws counts as nothing running and is logged, so a broken app cannot block its own fix. When the program did not load there are no apps, so nothing is busy and a restart always goes ahead.

**The calling chat.** An app that runs an agent sets `EPICENTER_CALLER=<app>/<id>` in that agent's environment, using the same id its `busy` reports. The command reads the variable and sends it as `except`. Serve leaves that one entry out. Everything else still counts.

### Guards

`POST /serve/exit` passes the three existing guards, then four more:

| Guard | What it stops |
| --- | --- |
| The method is POST | A link, an image tag, a prefetch |
| There is no `Origin` header | Every page in a browser, including the home's own UIs. Browsers send `Origin` on every POST. |
| `Host` is `127.0.0.1` or `localhost` at serve's port | Another device coming through `tailscale serve`, whose `Host` is a `*.ts.net` name |
| `x-epicenter-home` is present and names this home | A program aimed at another home's port. Also a second wall against pages: a page cannot add a custom header across sites without a preflight, and serve answers none. |

`GET /serve/` is read-only and passes the same guards as the listing.

Both routes answer before and without the program. They must not wait for `epicenter.ts` to load, so a restart works when an import hangs as well as when it fails.

### Install

On macOS, `epicenter serve install` writes `~/Library/LaunchAgents/<label>.plist` and loads it with `launchctl bootstrap gui/<uid>`:

| Key | Value | Why |
| --- | --- | --- |
| Label | `com.epicenter.serve.<folder-name>-<hash>` | See the label decision. The folder name is lower case, with anything outside `[a-z0-9-]` replaced. |
| ProgramArguments | `<the Bun running install>`, `--no-install`, `<home>/node_modules/.bin/epicenter`, `serve` | The home's own pinned Epicenter, not a global one. `--no-install` stops Bun fetching a missing package in the background. |
| WorkingDirectory | The home's folder | Serve refuses to start anywhere else. |
| Environment | `PATH` from the installing shell, with repeats removed; `EPICENTER_SERVE_JOB=<label>` | Apps run programs such as `git`. launchd's own PATH is `/usr/bin:/bin:/usr/sbin:/sbin`. |
| StandardOutPath, StandardErrorPath | `~/Library/Logs/Epicenter/<label>.log` | As today. |
| RunAtLoad, KeepAlive | true | Start at login; start again after any exit. |

Install prints the label, the file and the log, then waits for serve and reports as restart does. It decides by what it finds:

| What install finds | What it does |
| --- | --- |
| No job, no serve | Write, load, wait, report |
| This home's job, file identical, loaded | Nothing; say it is already installed |
| This home's job, file differs | Replace: `bootout`, write, `bootstrap`. This restarts serve, so the check and the running-work refusal apply first. |
| `EPICENTER_SERVE_JOB` is in its own environment and a replace is needed | Refuse. The command is running inside the serve it would stop, and would be killed between `bootout` and `bootstrap`, leaving serve down. Say to run it from a terminal. |
| A serve answers for this home but is not this job (a terminal, or a `launchctl submit` job) | Refuse, naming its pid. A second serve would lose the lock and launchd would retry every 10 seconds forever. |
| `<home>/node_modules/.bin/epicenter` is missing | Refuse; say `bun install` |

`epicenter serve uninstall` runs `launchctl bootout gui/<uid>/<label>` and deletes the file. A job that is not loaded or a file that is not there is not an error. It leaves the log. It refuses from inside serve, like a replace, and applies the running-work refusal unless forced.

**Findable.** One home has one label, worked out from its folder, with one file on disk at a known path. `GET /serve/` says which job, if any, runs the serve that answered, and its pid. A stray is then "a serve for this home whose `job` is empty", and install names it instead of starting a rival.

**Linux.** `install` and `uninstall` choose by `process.platform` between small supervisor modules with one shape (the job's label, file and log for a home; install; uninstall). Only `darwin` is built. On Linux both answer that it is not built yet, print the home's label, and point at the README, which gets a short section: a `systemd --user` unit with `Restart=always`, `WorkingDirectory=<home>`, `Environment=EPICENTER_SERVE_JOB=<label>`, and `loginctl enable-linger <user>` so the unit runs without a login session. `check` and `restart` need no supervisor code and work on Linux as written.

**Windows.** Not supported natively; run the home in WSL2 and follow the Linux note.

### A Mac app

The Mac app proposed on 2026-11-10 may still come: a window and menu bar item over a home, possibly carrying its own Bun and `epicenter`. This spec leaves room for it by keeping serve indifferent to who supervises it:

- **Serve never asks who started it.** A restart is serve exiting. `check`, `restart` and `GET /serve/` work the same under the command's job, the app's job, systemd, or a terminal (where restart refuses, since nothing would start serve again).
- **The app is another supervisor, not a second serve.** It registers its own login job; on current macOS that is a LaunchAgent inside the app bundle, registered with `SMAppService` and shown in System Settings under Login Items. That job sets `EPICENTER_SERVE_JOB`, so `GET /serve/` names it. `install` already refuses when a serve for this home runs under another job, so the command and the app never run rival serves. A home uses one supervisor: run `uninstall` before the app takes over, and the reverse.
- **The app is a client of serve.** Its window shows what serve already serves: `/apps/` for the UIs and `/files/` for the home's files as they are, Markdown included. Its menu bar reads `GET /serve/` for whether serve is up, what is running and any program problem. Its Restart item runs `epicenter serve restart`; being a program on this computer, it passes the exit route's guards, which is why "Restart from a UI or a phone" stays deferred only for pages and other devices. The app adds no route and no action of its own.
- **Left to the app's own spec:** whether a bundled `epicenter` or the home's pinned one runs serve (the job's program path), and how a bundle's fixed LaunchAgent names its home's folder.

## Target shape

```txt
epicenter serve restart [--force]

  1. Find the home. Read GET /serve/.
       not answering        -> NotStarted: serve is not running
       no job               -> NotStarted: serve would not come back; epicenter serve install
  2. Run epicenter serve check as a child process.
       problem              -> NotStarted: the problem; serve untouched
  3. POST /serve/exit { force, except: $EPICENTER_CALLER }
       work is running      -> NotStarted: the list; "--force cuts these"
       exiting              -> { pid, startedAt } of the process that will exit
  4. Poll GET /serve/ until a different pid answers and its program has loaded.
       up                   -> Ok: version, apps count, and the problem if there is one
       60 seconds pass      -> Unreachable: serve has not come back; the log's path
```

```txt
GET /serve/
  { version, pid, startedAt, job?, loaded, problem?, busy: [{ id, what }] }

POST /serve/exit   body { force?: boolean, except?: string }
  { exiting: true, pid, startedAt }
  { exiting: false, busy: [{ id, what }] }
```

`busy` lists calls and scheduled runs as `{ id: "<app>/<action>", what }` and an app's own entries as `{ id: "<app>/<id>", what }`.

Serve answers the exit request, lets the response flush, then follows the path SIGTERM takes today: stop schedules, force-stop the server, release the lock, exit 0. launchd starts the next process. If the old one ran for under 10 seconds, launchd waits out the rest of the 10 first, which is why the command waits up to 60.

Exit codes follow the existing rule: 0 done, 2 did not run (`NotStarted`), 1 otherwise.

## Rejected alternatives

| Candidate | Why refused |
| --- | --- |
| Hot reload, or `bun --watch` | Several sessions edit the home at once. A reload would load half-written code. Already a README decision. |
| Two serves with a switch-over | The second cannot take the home's lock, and schedules would run twice during the overlap. |
| A Unix socket per home | Browsers and Tailscale need TCP. The port in `package.json` plus the lock already ties a serve to its folder. |
| Moving the chats into their own daemon | A second long-lived process to supervise. Revisit only if cut-off chats hurt in practice. |
| A parent app that owns serve (Rex-style) | Serve must outlive any app. |
| `launchctl kickstart -k` as the restart | macOS only, and serve gets no chance to refuse while work is running. |
| Restart as an action or an MCP tool | It would live in the program, and the program is what failed to load when a restart is most needed. |
| `launchctl submit` | Leaves a job with no file on disk. This is how the strays were made. |
| A drain before exit | launchd allows 5 seconds. Turns run for minutes. |
| A per-serve token for the exit request | Stronger than the guard on actions, which is none. |

## Implementation plan

### Phase 1: check and restart

- [ ] **1.1** Add `GET /serve/` and `POST /serve/exit` to `serve.ts`, ahead of the routes that wait for the program, with the four guards. Serve records its pid and start time, and reads `EPICENTER_SERVE_JOB`, reporting `job` only when it equals this home's label.
- [ ] **1.2** Track calls in flight where `callAction` is called, covering the route, MCP and schedules.
- [ ] **1.3** Add optional `busy` to `App` in `epicenter.ts`. `programOf` refuses one that is not a function.
- [ ] **1.4** Add `epicenter serve check`: a child process that runs `loadProgram` and exits.
- [ ] **1.5** Add `epicenter serve restart [--force]` in `cli.ts`. Let `--force` through the flag check for this command only. Update `HELP` and the file's header comment.
- [ ] **1.6** Put the label function where both serve and the supervisor module can import it.
- [ ] **1.7** Tests beside `serve.test.ts` and `home.e2e.test.ts`: each guard refuses; exit refuses while a call runs and while an app reports busy; `except` leaves out one entry; `--force` exits; both routes answer while the program is still loading and when it failed.

### Phase 2: install and uninstall

- [ ] **2.1** A supervisor module for `darwin`: the plist text, `bootstrap`, `bootout`. Tests run with a temporary `HOME` and a fake `launchctl` first on PATH, as the removed `service.test.ts` did (`git show 5a0ad0d833`).
- [ ] **2.2** `epicenter serve install` and `uninstall` in `cli.ts`, following the table under "Install".
- [ ] **2.3** The Linux and Windows answers, and the README's systemd note.

### Phase 3: the written record

- [ ] **3.1** `packages/core/README.md`: replace the "writes no service job and restarts nothing" decision; add decisions for the exit route's guards, the check's scope, `busy`, and the label. Update the command table and "Restart it after changing code".
- [ ] **3.2** `docs/vision.md`: change the "Keeping `serve` running is your job" sentence.
- [ ] **3.3** Propose a `docs/history.md` entry for Braden to accept: the job writer returns, macOS only, and why.
- [ ] **3.4** Delete this spec and run `bun run check:doc-paths`.

## Edge cases

### The check passes, then the new serve reports a problem

1. Another session saves a broken file between the check and the exit.
2. The new serve loads with a problem.
3. The command reports the problem. Fix the file and run restart again; with no apps, nothing is busy.

### The program failed to load and serve is up

1. Serve answers only its problem.
2. `/serve/` and `/serve/exit` still answer, since they do not need the program.
3. Restart runs the check. It refuses until the import is fixed, then goes ahead.

### The check imports the program beside the running serve

1. Importing `epicenter.ts` builds every app.
2. An app that took an exclusive resource while being built (a port, a lock) would fail the check for a reason that is not real.
3. The home's `bun -e "await import('./epicenter.ts')"` habit already depends on apps not doing this. State it in the README as a rule for apps.

### An action that only reports

1. `action.ts` documents an action that streams changes until its caller leaves.
2. With a UI open, such a call is always in flight, and every restart would need `--force`.
3. A grep of the home found none today. See Open question 3.

### Restart from a chat

1. The check runs and passes.
2. Serve exits; launchd kills the chat's agent and, most likely, the command.
3. The chat shows **Continue**. The agent runs `epicenter` to see what came up.

### A Mac that restarts with nobody logged in

A launchd agent starts at login, not at boot. A headless Mac needs automatic login. Say so in the README.

### The log

Nothing rotates `~/Library/Logs/Epicenter/<label>.log`. Not changed here.

## Open questions

1. **Should a home be able to add its own check to restart?**
   - Options: (a) no, the load check only; (b) `"epicenter": { "port": 4747, "check": "bun run typecheck" }` in `package.json`, run after the load check.
   - **Recommendation**: (a) now. Add (b) only if a restart ships a break that a typecheck would have caught.

2. **Is `EPICENTER_CALLER` the right way to leave out the calling chat?**
   - It needs one process per chat, which Claude's SDK gives. Codex runs chats through one shared server, so it may not be able to set an environment variable per chat. Those agents would see their own turn in the refusal and need `--force`.
   - Options: (a) the environment variable, with `--force` as the fallback; (b) no automatic exclusion, and every chat forces, which wears the guard down.
   - **Recommendation**: (a). Check what Codex and Antigravity allow before settling the name.

3. **Should calls in flight count, given actions that only report?**
   - Options: (a) every call counts, and the first streaming action gets an opt-out on `defineAction`; (b) only scheduled runs and `busy` count.
   - **Recommendation**: (a). A backup or a mail sync cut halfway is the case the refusal exists for.

4. **Should install take over a stray serve instead of refusing?**
   - It could ask the stray to exit through `/serve/exit` and then load the job. A `launchctl submit` job would start it again, and the two would fight.
   - **Recommendation**: refuse and name the pid. Check that `launchctl list` shows the pid, so the message can say how to find the job.

## Adjacent work

- In Braden's home, not this repo: once this ships, the AGENTS.md line about restarting shrinks to "restart with `epicenter serve restart`", and `apps/README.md` drops the `bun -e` step. Run the first `epicenter serve install` from a terminal, not a chat: today's hand-written job does not set `EPICENTER_SERVE_JOB`, so install cannot tell it is inside serve.
- In the home: each chat app returns `busy` and sets `EPICENTER_CALLER`.
- Log rotation: not needed now.
- A compiled `epicenter` binary, later. macOS grants permissions such as Full Disk Access to a program, and the program running serve today is `bun`, so a grant Flights needs reaches every Bun script on the Mac. A binary of its own, at a stable path, would hold the grant alone, and the job's ProgramArguments would name it instead of Bun. This needs no window or app. Check first that a compiled binary can still load a home's `epicenter.ts` and its apps at run time. On Linux there is no such grant, so there it is only a convenience.

## Success criteria

- [ ] `epicenter serve restart` with a broken `epicenter.ts` prints the problem, exits 2, and the running serve's pid is unchanged.
- [ ] With a loading program, it exits 0 and reports a new pid, the version and the app count.
- [ ] While another chat's turn runs, it refuses and names the turn; `--force` goes ahead.
- [ ] Run from a chat, the restart happens and that chat recovers with **Continue**.
- [ ] A POST to `/serve/exit` from an app's UI page, from another site, and through the tailnet address is refused each time.
- [ ] On a Mac with no job, `bun install` then `epicenter serve install` leaves serve running and prints the label, file and log. `epicenter serve uninstall` leaves no loaded job and no file.
- [ ] Running install in Braden's home replaces the hand-written job under the same label.
- [ ] `bun run typecheck` and `bun test` pass in `packages/core`; the README, vision and proposed history entry are updated; this spec is deleted.

## References

- `packages/core/src/command/cli.ts` - `runCommand`, the flag check in `runCli`, `HELP`
- `packages/core/src/command/serve.ts` - `guard`, `createHandler`, `serveHome` and its stop path
- `packages/core/src/command/program.ts` - `loadProgram`, `programOf`
- `packages/core/src/command/run.ts` - `callAction`, where calls are counted
- `packages/core/src/command/home-lock.ts` - the lock a second serve loses
- `packages/core/src/epicenter.ts` - the `App` type that gains `busy`
- `packages/core/README.md` - the Decisions this reverses, near "The command writes no service job"
- `docs/history.md` - the 2026-11-17 entry on `epicenter service`
- `git show 5a0ad0d833` - the removed `service.ts` and its tests: label, plist text, the fake `launchctl`
