# Serve reloads itself on request

**Date**: 2026-12-09
**Status**: Draft
**Owner**: Braden

## One sentence

A running serve, when asked, checks that the home's `epicenter.ts` loads and then replaces itself in place with a fresh copy, so a restart is one command that works the same in a terminal or under launchd and cannot take every app down.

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
epicenter serve restart    ask the running serve to check its code and reload
```

Setup stays `cd <home> && epicenter serve`. Anyone who may call an action may restart.

## The three rules

1. **Serve may stop at any moment, and apps resume from what is on disk.** A power cut, a crash or sleep can already stop it, and the home's apps are built for that: Photos picks up a cut-short run, Mail's apply survives a restart, a chat offers **Continue**. So a restart asks no permission of running work. It may cut another chat mid-turn; Braden presses **Continue**, and accepts that.
2. **Serve only reloads into code that loads, and serve itself checks.** A program that does not load is the one failure that takes down every app; any other bug breaks only the action that changed. Because serve runs the check, every caller that passes the existing guards may restart: the command, a chat, the home's UIs, a phone over the tailnet, a future Mac app. Typecheck and tests stay part of committing.
3. **One serve per home.** The SQLite lock in `home-lock.ts` already enforces it. Nothing to add.

## Target shape

```txt
GET /serve/
  { version, pid, startedAt, loaded, problem? }

POST /serve/restart
  { restarting: false, problem }           the check failed; serve keeps running
  { restarting: true, pid, startedAt }     then serve reloads
```

Both routes pass the three existing guards and no others. Both answer without waiting for the program, so they work while an import hangs and after one failed. `loaded` is false until the import finishes.

```txt
POST /serve/restart
  1. Check: run loadProgram in a throwaway Bun process started in the home's folder.
       problem, or no answer within a time limit  -> answer the problem; change nothing
  2. Answer, and let the response flush.
  3. Stop schedules.
  4. Stop descendant processes.
  5. Close the server and the lock.
  6. execve(the same Bun, the same arguments)
```

```txt
epicenter serve restart
  serve not answering              -> the command's usual answer for that
  { restarting: false, problem }   -> NotStarted: the problem
  { restarting: true }             -> poll GET /serve/ until startedAt changes and loaded is true
       same pid, new startedAt     -> Ok: version, app count, and the problem if there is one
       60 seconds pass             -> Unreachable: serve has not come back
```

The command takes no flags. Exit codes follow the existing rule: 0 done, 2 `NotStarted`, 1 otherwise.

## What was tested

With Bun 1.4.5, where `typeof process.execve === 'function'`:

| Test | Result | What it means |
| --- | --- | --- |
| A script holding a `BEGIN IMMEDIATE` SQLite lock and listening on 127.0.0.1 re-exec'd itself twice | Each generation kept its pid, took the lock again and bound the port; the last answered HTTP | The mechanism works. Stdout and stderr are inherited, so terminal output and launchd's log continue. |
| The same script with three `sleep` children | All three survived each `execve` | Serve must stop its descendants itself (step 4): the chats' Agent SDK processes, Codex's app-server and so on. |
| A child that called `setsid`, and a grandchild whose parent had exited | The first still listed serve as its parent in `ps`; the second listed pid 1 | Walking `ps -axo pid=,ppid=` from serve's pid finds a process with its own session or group. It cannot find one that was orphaned on purpose. |
| `bun --no-install t.ts serve`, printing `process.argv` and `process.execArgv` | `argv` was `[bun, t.ts, "serve"]`; `--no-install` was only in `execArgv` | Re-exec with `[argv[0], ...process.execArgv, ...argv.slice(1)]`. The command's shebang passes `--no-install`, and plain `process.argv` would drop it. |
| `.env` said `FOO=one`; the script rewrote it to `FOO=two` plus a new `BAR`, then re-exec'd with `process.env` | The new image read `FOO=one` and `BAR=new` | Bun does not let `.env` replace a variable already in the environment. Passing `process.env` pins every old `.env` value. See the open question. |

## Design decisions

| Decision | Class | Choice | Rationale |
| --- | --- | --- | --- |
| How serve reloads | 1 evidence | `process.execve` on itself, after cleaning up | Tested above. No supervisor is needed, so a terminal, launchd and systemd behave the same. |
| Who runs the check | 2 coherence | Serve, inside the restart route | A check in the command would need extra guards to keep other callers off the route. With serve checking, there is no unchecked way in. |
| What the check runs | 2 coherence | `loadProgram` and nothing else | Rule 2. `loadProgram`, not a bare import, so it also catches what serve refuses after the import: a bad app name, an input schema that does not compile, a `ui` folder that holds records. |
| Who may restart | 2 coherence | Any caller the existing guards pass | A UI page or a tailnet device may already run every action, including ones that delete records. |
| Running work | 2 coherence | Not asked | Rule 1. |
| Finding descendants | 1 evidence | Walk the process table by parent pid | Serve is not always a process group leader, so a group signal would miss children or hit a terminal's other jobs. Take one snapshot first: once a parent dies, its children list pid 1. |
| Stopping descendants | 3 taste | SIGTERM, a short wait, then SIGKILL | Rule 1 means none needs a long goodbye. |
| A descendant that escapes | 3 taste | Left running, not hunted | The same thing is left after a crash. An app that starts a detached process must cope with an old one at start-up. |
| `execve` throws after the server closed | 2 coherence | Log it and exit 1 | A supervisor starts serve again; in a terminal the message is the last line. |
| A second restart during a reload | 3 taste | Answer that one is under way | |
| Where the subcommand lives | 2 coherence | Under `serve` | `serve` is the only first word the command takes from the app namespace. |
| `epicenter serve check` | 3 taste | Not added | The route already runs it. Typecheck catches most of what it would before a commit. Add it if agents ask serve to restart only to learn whether the code loads. |
| Crash recovery | 2 coherence | Outside Epicenter | Vision principle 6: the operating system keeps serve running. Braden's hand-written plist keeps working unchanged. |
| Linux, Windows | 2 coherence | Linux works as is, since nothing is supervisor-specific. Windows: run the home in WSL2. | |

This does not bring back the `epicenter check` the core README refuses. That was a sweep of every record. This is the start-up check on code, run early, and it reads no record.

## What changes in the written record

`docs/vision.md` stays true: keeping serve running is still the owner's job, and Epicenter writes no service job. In `packages/core/README.md`:

| Decision today | Becomes |
| --- | --- |
| "The command writes no service job and restarts nothing." | It still writes no job and still never restarts after a failure. Serve reloads itself when asked. Both refusals stay. |
| "Serve imports the program once at start and never reloads." | Once per process image. A reload is asked for, never automatic, and the refusals (re-import on each call, a file watcher) stay. |
| (new) | Serve may stop at any moment; an app resumes from what is on disk. |
| (new) | The restart route's only check is that the program loads, and serve runs it. |

## Rejected alternatives

| Candidate | Why refused |
| --- | --- |
| `epicenter serve install` and `uninstall` | A launchd writer, a label scheme and a Linux seam, to save a developer one hand-written file. Reopen if people who are not developers run a home and cannot start it themselves (history, 2026-11-17). |
| `epicenter serve` as a small parent that restarts a child | It would handle crash and restart the same way, but it rebuilds process supervision against principle 6, and adds a second process, signal forwarding and an exit-code protocol. |
| Refusing while work runs (`busy`, call tracking, `--force`) | Rule 1. Apps must survive a power cut anyway, so the gate protected nothing an app cannot already recover. |
| Serve exits and a supervisor starts it again | Does nothing in a terminal, and needs serve to know whether it is supervised. |
| `launchctl kickstart -k` | macOS only, and no check runs first. |
| Hot reload, or `bun --watch` | Several sessions edit the home at once; a reload nobody asked for loads half-written code. |
| Two serves with a switch-over | The second cannot take the home's lock, and schedules would run twice. |
| A Unix socket per home | Browsers and Tailscale need TCP. |
| Moving the chats into their own daemon | A second long-lived process. Revisit only if cut-off chats hurt in practice. |
| A parent app that owns serve (Rex-style) | Serve must outlive any app. |
| Restart as an action or MCP tool | It would live in the program, which is what failed to load when a restart is most needed. |

## Edge cases

### Restart from a chat

The agent's shell is a descendant of serve, so step 4 stops the command before it can report. The check has already passed by then. The chat shows **Continue**, and the agent runs bare `epicenter` to see what came up.

### The check passes, then the new image reports a problem

Another session saved a broken file in between. Serve is up with its problem, both routes still answer, and the command reports it. Fix the file and restart again.

### The check loads the program beside the running serve

An app that takes a port or a lock while it is being built would fail the check for a reason that is not real. The home's `bun -e` habit already depends on apps not doing this. State it in the README as a rule for apps.

### Bun was upgraded since serve started

`process.execPath` now names the new Bun, so the reload picks it up. If the path is gone, `execve` throws; see the decision above.

## Implementation plan

### Phase 1: routes and reload

- [ ] **1.1** `GET /serve/` and `POST /serve/restart` in `serve.ts`, ahead of the routes that wait for the program. Serve records its start time.
- [ ] **1.2** The check: a throwaway process that runs `loadProgram` and prints the problem, with a time limit. It exits with `process.exit`, since an app may leave a timer running.
- [ ] **1.3** The reload: stop schedules, stop descendants, close the server and lock, `execve`. Share the first and third steps with the SIGTERM path.
- [ ] **1.4** `epicenter serve restart` in `cli.ts`; update `HELP` and the header comment.
- [ ] **1.5** Tests beside `serve.test.ts` and `home.e2e.test.ts`: a broken program is refused and the start time does not change; a good one comes back with the same pid and a new start time; a child process is gone afterwards; both routes answer while the program loads and after it failed; a page from another origin is refused.

### Phase 2: the written record

- [ ] **2.1** `packages/core/README.md`: the table above, the command table, and "Restart it after changing code".
- [ ] **2.2** Propose a `docs/history.md` entry for Braden to accept: serve reloads itself; `serve install` and a parent loop were refused again, and why.
- [ ] **2.3** Delete this spec and run `bun run check:doc-paths`.

## Open questions

1. **Which environment does the new image get?**
   - Passing `process.env` keeps old `.env` values, so an edited secret would need a full stop and start. The check has the same problem if it inherits serve's environment.
   - Options: (a) pass `process.env` minus every name the home's `.env` files define, old or new, so Bun reads them fresh; (b) pass `process.env` and document that `.env` edits need a full stop.
   - **Recommendation**: (a), with the same environment for the check. It changes one case: a variable set both outside and in `.env` now takes the `.env` value after a reload. Verify which `.env` files Bun reads for serve before building.

## Adjacent work

- In Braden's home, not this repo: AGENTS.md's restart line shrinks to "restart with `epicenter serve restart`", and `apps/README.md` drops the `bun -e` step. Its decision that `tools.test.ts` runs "before every restart of serve" no longer holds; a missing program now fails where it starts, which that decision already allows for.
- A Mac app (history, 2026-11-10) would run `epicenter serve` as its login item, read `GET /serve/` for its menu bar and post to the same restart route. Nothing in serve changes for it.
- A compiled `epicenter` binary, later. macOS grants permissions such as Full Disk Access to a program, and the program running serve today is `bun`, so a grant one app needs reaches every Bun script on the Mac. Check first that a compiled binary can load a home's `epicenter.ts` at run time, and that it can re-exec itself.

## Success criteria

- [ ] With a broken `epicenter.ts`, `epicenter serve restart` prints the problem and exits 2; serve's pid and start time are unchanged.
- [ ] With a loading program, it exits 0 and reports the same pid, a new start time, the version and the app count.
- [ ] It works in a terminal and under Braden's existing launchd job, with no change to the plist. launchd does not start a second serve, and the log keeps filling.
- [ ] After a reload, no process that serve started is left, and a changed `.env` value is in effect.
- [ ] Run from a chat, the reload happens and that chat recovers with **Continue**.
- [ ] `bun run typecheck` and `bun test` pass in `packages/core`; the README and proposed history entry are written; this spec is deleted.

## References

- `packages/core/src/command/serve.ts` - `guard`, `createHandler`, `serveHome` and its stop path
- `packages/core/src/command/cli.ts` - `runCommand`, `HELP`
- `packages/core/src/command/program.ts` - `loadProgram`
- `packages/core/src/command/home-lock.ts` - the lock each new image takes again
- `packages/core/README.md` - the two decisions that change, near "Serve imports the program once"
- `docs/vision.md` - principle 6
- `docs/history.md` - 2026-11-17, `epicenter service` dropped; 2026-11-10, the Mac app
