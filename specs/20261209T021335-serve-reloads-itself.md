# Serve restarts itself on request

**Date**: 2026-12-09
**Status**: Draft
**Owner**: Braden

## One sentence

A running serve, when asked, checks that the home's `epicenter.ts` loads and then replaces itself in place with a fresh copy, so a restart is one command that works the same in a terminal or under launchd and almost never takes every app down.

## Overview

`epicenter serve restart` posts to a new route. Serve runs the start-up check in a throwaway process, answers, stops what it started, and calls `execve` on itself: same pid, same terminal or launchd job, fresh import. Epicenter installs nothing and supervises nothing.

## Motivation

### Current state

`runCommand` in `packages/core/src/command/cli.ts` refuses any word after `serve`. Serve (`serve.ts`) takes the home's lock, binds `127.0.0.1:<port>`, then imports `epicenter.ts` once. `loadProgram` never throws: a broken import leaves serve up with no apps and one `problem`. The only way to run changed code is to end the process and start another.

1. **A restart can take down every app, chats included.** Nothing checks the program before serve exits. The chat apps run inside serve, so the agents that could fix a broken import go down with it.
2. **The safe restart is a ritual.** The home's AGENTS.md says to run the typecheck, the tests and `bun -e "await import('./epicenter.ts')"` first, and never to restart from a chat.
3. **A restart depends on what started serve.** Under launchd it is `launchctl`; in a terminal it is Ctrl-C and the up arrow. Neither can be done from a phone.

### Desired state

```txt
epicenter serve            run the home (unchanged)
epicenter serve restart    ask the running serve to check its code and restart
epicenter serve check      say whether the home's code loads; start nothing
```

`epicenter serve` now works from any folder in the home, like every other command, and reads no `.env`. Anyone who may call an action may restart.

## What it promises, and what it does not

A restart refuses code that does not load. Two cases remain, both narrow:

- **A file changes between the check and the exec.** The window is the few seconds serve spends stopping what it started. The new serve then comes up with no apps and one `problem`, as it does today. The route still answers, so fixing the file and restarting again recovers it, but not from a chat, since the chats are apps.
- **In a terminal, a new serve that dies stays dead.** If `execve` throws, or the new serve cannot take the lock or the port, the process exits and nothing starts it again. Under launchd the job does.

## The three rules

1. **Serve may stop at any moment, and apps resume from what is on disk.** A power cut, a crash or sleep can already stop it, and the home's apps are built for that: Photos picks up a cut-short run, Mail's apply survives a restart, a chat offers **Continue**. So a restart asks no permission of running work. It may cut another chat mid-turn; Braden presses **Continue**, and accepts that.
2. **Serve only restarts into code that loads, and serve itself checks.** A program that does not load is the one failure that takes down every app; any other bug breaks only the action that changed. Because serve runs the check, every caller that passes the existing guards may restart: the command, a chat, the home's UIs, a phone over the tailnet, a future Mac app. Typecheck and tests stay part of committing.
3. **One serve per home.** The SQLite lock in `home-lock.ts` already enforces it. Nothing to add.

## Target shape

```txt
POST /serve/restart
  { restarting: false, problem }   serve keeps running: the check failed, a restart
                                   is already under way, or this Bun has no execve
  { restarting: true }             then serve restarts

GET /actions/                      the listing gains startedAt
```

The restart route passes the existing guards in `guard` and no others. It answers without waiting for the program, so it works while an import hangs and after one failed. Each restart writes one line on stderr naming the caller as far as the request does: Tailscale's login header, `Origin`, `User-Agent`.

There is no status route. The listing carries `startedAt`, and bare `epicenter` prints it ("started 12s ago").

```txt
POST /serve/restart
  0. No process.execve, or a restart under way  -> answer that; change nothing
  1. Check (below). A problem, or no answer in time -> answer the problem; change nothing
  2. Answer, and let the response flush.
  3. Stop schedules and stop accepting requests.
  4. Stop descendants, at most 3 rounds:
       snapshot descendants by walking parent pids
       SIGTERM them; wait up to about 3 s for them to be reaped
       SIGKILL the rest; wait for them to be reaped
       snapshot again; stop when it is empty
     Any left after round 3: log them and go on. This never blocks the restart.
  5. Close the server and the lock.
  6. process.execve(execPath, [argv0, ...execArgv, ...argv.slice(1)], process.env)
       throws -> log it and exit 1
```

**The check** is `epicenter serve check`, spawned as step 6 will exec serve: `execPath`, `execArgv`, the same `bin`, then `serve check`. It moves to the home's folder, runs `loadProgram` with serve's environment, prints the problem and exits 0 or 2. It takes no lock, binds no port and does not prepare `.epicenter/`. Anyone can run it by hand to learn whether the code loads. It has a time limit; on timeout serve kills the check's whole process tree.

**The wait in step 4** has two reasons. An agent's `git commit` killed outright leaves `.git/index.lock`, so SIGTERM comes first with time to finish. And a child that exits after the exec is never reaped: it stays `<defunct>` for as long as serve runs, so serve reaps each one before it execs.

```txt
epicenter serve restart
  serve not answering              -> the command's usual answer for that
  { restarting: false, problem }   -> NotStarted: the problem
  { restarting: true }, or the connection is cut after the POST
       -> poll GET /actions/ until startedAt is later than the moment of the POST
            it is                              -> Ok: version, app count, and the problem if there is one
            60 s, the port refuses connections -> Unreachable: serve has not come back
            60 s, the port accepts but the listing does not answer
                                               -> Unreachable: serve is up but still loading or hung
```

A cut connection means "maybe restarting", so the command compares against its own clock; it runs on the same computer as serve. The command takes no flags. Exit codes follow the existing rule: 0 done, 2 `NotStarted`, 1 otherwise.

## What was tested

With Bun 1.4.5, where `typeof process.execve === 'function'`:

| Test | Result | What it means |
| --- | --- | --- |
| A script holding a `BEGIN IMMEDIATE` SQLite lock and listening on 127.0.0.1 re-exec'd itself twice | Each generation kept its pid, took the lock again and bound the port; the last answered HTTP | The mechanism works. Stdout and stderr are inherited, so terminal output and launchd's log continue. |
| The same script with three `sleep` children | All three survived each `execve` | Serve must stop its descendants itself (step 4): the chats' Agent SDK processes, Codex's app-server and so on. |
| A child that exited after its parent's `execve` (two reviewers) | It stayed `<defunct>` | The new image does not know the child, so serve waits for each one before the exec. |
| A child that called `setsid`, and a grandchild whose parent had exited | The first still listed serve as its parent in `ps`; the second listed pid 1 | Walking `ps -axo pid=,ppid=` from serve's pid finds a process with its own session or group. It cannot find one that was orphaned on purpose. |
| `bun --no-install t.ts serve`, printing `process.argv` and `process.execArgv` | `argv` was `[bun, t.ts, "serve"]`; `--no-install` was only in `execArgv` | Re-exec with `[argv[0], ...process.execArgv, ...argv.slice(1)]`. The command's shebang passes `--no-install`, and plain `process.argv` would drop it. |
| `.env` said `FOO=one`; the script rewrote it to `FOO=two` plus a new `BAR`, then re-exec'd with `process.env` | The new image read `FOO=one` and `BAR=new` | Bun does not let `.env` replace a variable already in the environment, so a restart could never re-read an edited value. One reason serve stops reading `.env`. |
| A folder with `.env` holding `FOO`, run four ways | Plain `bun t.ts` read `FOO`. `bun --no-install --no-env-file t.ts` did not, and both flags were in `execArgv`. With `env = false` in `bunfig.toml`, plain `bun` did not. Run from a subfolder, plain `bun` did not | The flag works and survives the re-exec. Bun reads `.env` only from the folder it starts in, so without the flag, what serve reads would depend on where it was started. |
| `findHome` in `home.ts`, read | It reads `epicenter.port` and ignores other keys | A home may keep its own keys in the `epicenter` block with no core change. |

## Design decisions

| Decision | Class | Choice | Rationale |
| --- | --- | --- | --- |
| How serve restarts | 1 evidence | `process.execve` on itself, after cleaning up | Tested above. No supervisor is needed, so a terminal, launchd and systemd behave the same. |
| No `execve` | 2 coherence | Detect it and answer plainly | Bun marks `process.execve` experimental. |
| Who runs the check | 2 coherence | Serve, inside the restart route | A check in the command would need extra guards to keep other callers off the route. With serve checking, there is no unchecked way in. |
| What the check runs | 2 coherence | `loadProgram` and nothing else, started exactly as the exec will start serve | Rule 2. `loadProgram`, not a bare import, so it also catches what serve refuses after the import: a bad app name, an input schema that does not compile, a `ui` folder that holds records. The same executable and arguments, so the check cannot pass under a different Bun or flag. |
| The environment | 1 evidence | `process.env` as is, for the check and the exec | Serve reads no `.env`, so nothing in it can go stale. A home reads its secrets from a file of its own, per call (below). |
| `.env` | 2 coherence | Serve reads none: the bin's shebang becomes `#!/usr/bin/env -S bun --no-install --no-env-file` | It deletes the start-folder refusal, the question of what a restart re-reads, and the vision's caveat about a committed `.env`. Variables from the shell or a plist still arrive. |
| Where serve starts | 2 coherence | `process.chdir(home.folder)` at start, replacing the refusal to start outside the home | The refusal existed so Bun read the home's `.env`. Relative paths still resolve against the home. Nothing else in core depends on it: only its message, the comment on `serveHome`, `HELP` and two README lines name it, and no test covers it. |
| A serve started as `bun <path to bin> serve`, where the shebang's flags do not apply | 3 taste | Serve does not guard it; whoever writes that command passes `--no-env-file`, and the README says so | Serve cannot undo it: Bun has read `.env` before any of serve's code runs, and the re-exec carries those values on in `process.env`. It also cannot see it reliably, since `env = false` in a home's `bunfig.toml` turns `.env` off with no flag. A home with no `.env` has nothing to guard. |
| `epicenter serve check` | 2 coherence | Public, listed in `HELP` | Serve needs the mode to check itself, a word keeps the check's arguments the same as the exec's, and an agent can ask whether the code loads without restarting. |
| Who may restart | 2 coherence | Any caller the existing guards pass | A UI page or a tailnet device may already run every action, including ones that delete records. |
| Running work | 2 coherence | Not asked | Rule 1. |
| Finding descendants | 1 evidence | Walk the process table by parent pid, from a snapshot taken before any signal | Serve is not always a process group leader, so a group signal would miss children or hit a terminal's other jobs. Once a parent dies, its children list pid 1. |
| Stopping descendants | 1 evidence | SIGTERM, a wait of about 3 s, SIGKILL, and a second look, at most 3 rounds | See the two reasons above. The second look catches a child something respawned. |
| A descendant still there after round 3, or one orphaned on purpose | 3 taste | Logged and left; the exec goes ahead | The same thing is left after a crash. A stuck process must not decide whether serve can restart. |
| A second restart during one | 3 taste | `{ restarting: false, problem }` saying one is under way | The first may still fail its check, so the second caller must not wait on it. |
| Reporting state | 2 coherence | `startedAt` in the listing; no `GET /serve/` | The command needs one fact, and the listing already answers. |
| Where the subcommand lives | 2 coherence | Under `serve` | `serve` is the only first word the command takes from the app namespace. |
| Crash recovery | 2 coherence | Outside Epicenter | Vision principle 6: the operating system keeps serve running. Braden's hand-written plist keeps working unchanged. |
| Linux, Windows | 2 coherence | Linux works as is, since nothing is supervisor-specific. Windows: run the home in WSL2. | |

This does not bring back the `epicenter check` the core README refuses. That was a sweep of every record. This is the start-up check on code, run early, and it reads no record.

**Fallback, if `execve` misbehaves:** serve passes the check, exits, and a supervisor starts it again. That deletes the descendant walk and the reaping, but it does nothing in a terminal: a home then needs a supervisor.

## A rule for apps

Building the program beside a running serve writes nothing shared, starts no work and takes no lock. The check depends on it, as the home's `bun -e` habit already did. Write it in the core README and test it in the home.

Braden's home already holds to it for its synced stores. Since its commit 778688cc1 a store holds SQLite's exclusive lock from open to close, so a second process cannot open one. Stores open on first use, not when `epicenter.ts` loads, so the check opens none.

## In Braden's home, landing first

Not this repo. Core's restart depends on the first item.

- **Secrets leave the environment, and `.env` is deleted.** They move to `.epicenter/secrets.env`, and the home's own `secret()` reads the file on each call, so an edited secret needs no restart.
- **The launchd plist adds `--no-env-file`.** It runs `bun --no-install <home>/node_modules/.bin/epicenter serve`, so the shebang does not apply. With `.env` gone this changes nothing for this home; it keeps the plist a correct example.
- **`EPICENTER_ORIGIN` moves beside `port`** in `package.json`'s `epicenter` block, read by the home's `epicenter.ts`. Revisit if a second computer ever runs the home, since the file is committed.
- **A cut run looks the same as after `kill -9`.** Test a chat turn, and a Photos or Mail run, cut by a restart: the state on disk matches what `kill -9` of serve leaves, so the chat offers **Continue** and does not say "failed". An app that records failure when its child gets SIGTERM is fixed in the app.
- AGENTS.md's restart line shrinks to "restart with `epicenter serve restart`", and `apps/README.md` drops the `bun -e` step. Its decision that `tools.test.ts` runs "before every restart of serve" no longer holds.

## What changes in the written record

In `docs/vision.md`, keeping serve running is still the owner's job, and Epicenter writes no service job. Rule 4 loses its caveat, "Serve does not yet refuse a `.env` that Git would commit, so the owner's `.gitignore` guards it": serve reads none. In `packages/core/README.md`:

| Decision today | Becomes |
| --- | --- |
| "The command writes no service job and restarts nothing." | It still writes no job and still never restarts after a failure. Serve restarts itself when asked. Both refusals stay. |
| "Serve imports the program once at start and never reloads." | Once per process image. A restart is asked for, never automatic, and the refusals (re-import on each call, a file watcher) stay. |
| (new) | Serve may stop at any moment; an app resumes from what is on disk. |
| (new) | The restart route's only check is that the program loads, and serve runs it. |
| (new) | The rule for apps above. |
| (new) | A scheduled occurrence that falls inside a restart is skipped, and a scheduled run a restart cuts is not retried, as after a crash. Refused: catching up the gap. |
| "...and serve refuses to start outside that folder ... Bun reads `.env` from the folder serve starts in." | The command finds its home the same way; serve moves to that folder and reads no `.env`. Refused: reading the home's `.env`, which tied serve to its start folder and went stale across a restart. |
| The layout's `.env` line, and "`epicenter serve` starts in the home's folder" | Removed and reworded. A home keeps its secrets where it chooses, such as a file under `.epicenter/` its own code reads. Starting serve as `bun <bin> serve` needs `--no-env-file`. |

## Rejected alternatives

| Candidate | Why refused |
| --- | --- |
| `epicenter serve install` and `uninstall` | A launchd writer, a label scheme and a Linux seam, to save a developer one hand-written file. Reopen if people who are not developers run a home and cannot start it themselves (history, 2026-11-17). |
| `epicenter serve` as a small parent that restarts a child | It would handle crash and restart the same way, but it rebuilds process supervision against principle 6, and adds a second process, signal forwarding and an exit-code protocol. |
| Refusing while work runs (`busy`, call tracking, `--force`) | Rule 1. Apps must survive a power cut anyway, so the gate protected nothing an app cannot already recover. |
| Marking a chat "cut by restart" | Rule 1: a restart is one more way serve stops, and **Continue** already covers it. |
| Catching up schedules missed during a restart | A crash skips them too. Vision: catch-up after downtime is a step up nobody has needed. |
| A status route (`GET /serve/`) | `startedAt` in the listing is enough until a Mac app exists. |
| `launchctl kickstart -k` | macOS only, and no check runs first. |
| Hot reload, or `bun --watch` | Several sessions edit the home at once; a reload nobody asked for loads half-written code. |
| Two serves with a switch-over | The second cannot take the home's lock, and schedules would run twice. |
| A Unix socket per home | Browsers and Tailscale need TCP. |
| Moving the chats into their own daemon | A second long-lived process. Revisit only if cut-off chats hurt in practice. |
| A parent app that owns serve (Rex-style) | Serve must outlive any app. |
| Restart as an action or MCP tool | It would live in the program, which is what failed to load when a restart is most needed. |

## Edge cases

### Restart from a chat

The agent's shell is a descendant of serve, so step 4 stops the command before it can report. The check has already passed by then. The chat shows **Continue**, and the agent runs bare `epicenter` to see what came up and when it started.

### Bun was upgraded since serve started

`process.execPath` now names the new Bun, so the check and the restart both use it. If the path is gone, the check cannot start and serve keeps running.

## Implementation plan

### Phase 1: route and restart

- [ ] **1.1** `POST /serve/restart` in `serve.ts`, ahead of the routes that wait for the program. Serve records its start time; the listing and bare `epicenter` show it.
- [ ] **1.0** `--no-env-file` in `bin.ts`'s shebang; `process.chdir(home.folder)` in place of the refusal in `serveHome`. Test: started through the bin from a subfolder, serve runs, and a `.env` in the home or the subfolder is not read.
- [ ] **1.2** `epicenter serve check` and its caller: the spawn, the time limit, the kill of the check's process tree. The check exits with `process.exit`, since an app may leave a timer running.
- [ ] **1.3** The restart: steps 3 to 6. Share stopping schedules and closing the server with the SIGTERM path.
- [ ] **1.4** `epicenter serve restart` and `serve check` in `cli.ts`; update `HELP` and the header comment.
- [ ] **1.5** Tests beside `serve.test.ts` and `home.e2e.test.ts`:
  - a broken program is refused and `startedAt` does not change; a good one comes back with the same pid and a later `startedAt`
  - the route answers while the program loads and after it failed; a page from another origin is refused; a second request during a restart is told one is under way
  - the check takes no lock and binds no port; a check that hangs is killed with its children
  - no descendant and no `<defunct>` entry is left; a child that ignores SIGTERM is killed
  - a second serve is still refused after a restart
  - an open streaming response ends for its client and the restart completes
  - without `process.execve`, the route answers the problem and serve keeps running
  - the command: a cut connection after the POST still ends in Ok; a listing that never answers gives "up but still loading or hung"
- [ ] **1.6** By hand, a scratch launchd job running a scratch home: the pid is kept, launchd starts no second serve, and the log continues.

### Phase 2: the written record

- [ ] **2.1** `packages/core/README.md`: the table above, the command and route tables, and "Restart it after changing code".
- [ ] **2.2** Propose a `docs/history.md` entry for Braden to accept: serve restarts itself; `serve install` and a parent loop were refused again, and why.
- [ ] **2.3** Delete this spec and run `bun run check:doc-paths`.

## Adjacent work

- A Mac app (history, 2026-11-10) would run `epicenter serve` as its login item and post to the same restart route. A status route for its menu bar is designed then.
- A compiled `epicenter` binary, later. macOS grants permissions such as Full Disk Access to a program, and the program running serve today is `bun`, so a grant one app needs reaches every Bun script on the Mac. Check first that a compiled binary can load a home's `epicenter.ts` at run time, and that it can re-exec itself.

## Success criteria

- [ ] With a broken `epicenter.ts`, `epicenter serve restart` prints the problem and exits 2; serve's pid and `startedAt` are unchanged.
- [ ] `epicenter serve check` exits 0 or 2 beside a running serve and disturbs nothing.
- [ ] `epicenter serve` starts from a subfolder of the home, and a `.env` there or in the home is not read.
- [ ] With a loading program, `epicenter serve restart` exits 0 and reports the version and the app count; the pid is the same and `startedAt` is later.
- [ ] It works in a terminal and under Braden's existing launchd job, with no change to the plist.
- [ ] After a restart, no process that serve started is left, running or `<defunct>`, and a second `epicenter serve` is refused.
- [ ] Run from a chat, the restart happens and that chat recovers with **Continue**.
- [ ] `bun run typecheck` and `bun test` pass in `packages/core`; the README and proposed history entry are written; this spec is deleted.

## References

- `packages/core/src/command/serve.ts` - `guard`, `createHandler`, `listingOf`, `serveHome` and its stop path
- `packages/core/src/command/bin.ts` - the shebang
- `packages/core/src/command/cli.ts` - `runCommand`, `HELP`, `homeText`
- `packages/core/src/command/program.ts` - `loadProgram`
- `packages/core/src/command/home.ts` - `findHome`
- `packages/core/src/command/home-lock.ts` - the lock each new image takes again
- `packages/core/README.md` - the two decisions that change, near "Serve imports the program once"
- `docs/vision.md` - principle 6
- `docs/history.md` - 2026-11-17, `epicenter service` dropped; 2026-11-10, the Mac app
