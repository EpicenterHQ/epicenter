# Whispering actions: one list for the screens, the palette, and the command

**Date**: 2026-12-01
**Status**: Draft
**Owner**: Braden
**Branch**: whispering-actions-spec

## One sentence

Every Whispering action is defined once in the page with `defineAction`, and the screens, a ⌘K palette, the global shortcuts, and `whispering <action> '<json>'` all run it through one runner inside the running app.

## How to read this spec

```txt
Read first:          One sentence, What it is like, Current state, Target shape,
                     Implementation plan, Success criteria
Read to change it:   Design decisions, Rejected alternatives, Edge cases
Open:                Open questions
```

## What it is like

You press ⌘K in Whispering and type "copy". "Copy latest transcript" runs as you
press Enter. You type "transcribe a file", and the palette shows a form with one
text box, `path`, and a switch, `cleanup`. Submitting runs it, and the transcript
appears as a toast and on Home.

In a terminal:

```bash
$ whispering actions
toggle-recording    Start a take, or stop the one under way
cancel-recording    Stop the take under way and keep nothing
copy-latest         Copy the latest transcript
transcribe-file     Transcribe an audio file, then clean it up      {path, cleanup?}
set                 Change one or more settings                     {<setting>?...}

$ whispering transcribe-file '{"path":"/Users/me/reply.m4a"}'
Thanks, I'll send it over tonight.

$ whispering set '{"transcription.local.model":"handy-computer/whisper-small-gguf@main/…"}'
null
```

The Settings screen shows the new model at once, because the same action ran.
An Epicenter action runs the same command to turn a voice reply into text, and
gets the dictionary and cleanup a take in the app gets. Adding an action to
`actions.ts` makes it a palette entry and a command at once; nothing else
changes.

## Current state

Behaviour lives in the page (`apps/whispering/src/lib/dictation.svelte.ts`,
692 lines; `data/`; `cleanup.ts`). Its methods return nothing and report by
toast:

```ts
// apps/whispering/src/lib/dictation.svelte.ts:632-678
toggle(trigger: Trigger = 'button') { ... return void start(trigger); ... },
press(name: ShortcutName, down: boolean) { ... },   // what each shortcut does
cancel: () => void cancel(),
transcribe: (id: string) => void transcribe(id),
```

The terminal is a second, separate path (`apps/whispering/src-tauri/src/cli.rs`,
merged in #2828): `whispering --transcribe-file <path>` runs the engine headless,
reads `settings.json` itself, keeps its own copy of the default model, and skips
the dictionary and cleanup. The single-instance plugin hands a second launch's
arguments to the open app, and `main.rs:54` ignores them.

Problems:

1. **Two ways in, two sets of rules.** The terminal's transcript differs from the
   app's (no dictionary, no cleanup), and `cli.rs` duplicates settings reading.
2. **No way to reach most of the app from outside.** Toggling, cancelling, and
   changing a setting need the window.
3. **No palette.** Actions are scattered across screens and `press`.

## Target shape

```txt
            apps/whispering/src/lib/actions.ts   every action, once (defineAction + field.*)
                              |
                     run(name, input, {onUpdate, signal})  -> {data, error}
        +----------+----------+-----------+-------------------------+
     Screens    Palette ⌘K  Shortcuts   outside calls (page bridge)
                (forms from                    ^
                 the fields)                   | one JSON line per frame
                                     Rust: socket file in a 0700 folder,
                                     moves lines, reads none of them
                                               ^
                                     whispering <action> '<json>'
                                     (scripts, agents, an Epicenter action)
```

Three invariants hold the shape together:

1. **One connection is one call.** The client writes one line,
   `{"action": ..., "input": ...}`. The app answers with zero or more
   `{"update": ...}` lines, then one `{"answer": {data, error}}`, and closes.
   Closing early cancels the call: the page aborts its `signal`.
2. **Rust moves lines; the page gives them meaning.** Rust never parses an
   action, its input, or its answer, except that the client reads the last
   line's `error` to choose an exit code.
3. **The frames are Epicenter's.** Updates and answers use the shapes in
   `packages/app/src/call.ts` and `answer.ts`, and the exit codes match
   `epicenter`: 0 done, 1 failed or may have run, 2 did not run.

The command is Whispering's one outside surface. There is no port, no HTTP, and
no MCP of its own. An agent runs the command. Anything that needs MCP or a phone
goes through the owner's Epicenter, whose action runs the command.

## Research findings

### `@epicenter/app` is close to usable from a page

| Module | Browser-safe | Note |
| --- | --- | --- |
| `src/action.ts`, `src/field.ts`, `src/answer.ts` | yes | typebox and wellcrafted only |
| `src/call.ts` | yes | "uses only web APIs, so a UI's bundle can carry it" |
| `src/index.ts` (the `.` export) | **no** | re-exports `replaceFile` (`disk.ts`: `node:fs`) and `defineData` (`records.ts`: `node:path`) |
| `src/command/run.ts` `callAction` | **no** | takes a whole `Program`, logs through `stderrJsonLines` |

`package.json` exports only `.`, `./client`, `./markdown`, `./time`.

**Implication**: add an `./action` export (`defineAction`, `field`, `Ok`, `Err`,
`defineErrors`, `ActionError` and its types), and split the input check, run, and
answer shaping out of `callAction` into a web-safe function both serve and
Whispering call.

### The UI parts exist

`packages/ui/src/command/` has the shadcn Command set, including
`command-dialog.svelte`. `packages/ui` also has `input`, `select`, `switch`,
`checkbox`, `textarea`, `label`.

### Transport options

| Option | Two-way | Cancel | Reachable from a website | Verdict |
| --- | --- | --- | --- | --- |
| Single-instance argv (`/tmp/<id>_si.sock`) | no | no | no | one-way; the second process exits before any answer |
| TCP 127.0.0.1 + HTTP | yes | yes | **yes**, guarded only by Host/Origin checks (`serve.ts:327-350`) | refused: a site could start the microphone or type into the front app |
| HTTP over a socket file | yes | yes | no | close second; needs an HTTP server in Rust for one client we ship |
| **JSON lines over a socket file** | yes | yes (close) | no | **chosen** |
| Request folder | yes | awkward | no | ids, stale files, cleanup; contradicts "an action call is a function call" |
| XPC, D-Bus, Apple Events | varies | varies | no | one platform each |

What no transport prevents: any program running as the owner can drive every
action the command exposes. The rules under "Action safety" below address that.

## Design decisions

| Decision | Class | Choice | Rationale |
| --- | --- | --- | --- |
| Where actions live | 2 | `src/lib/actions.ts`: `createActions(dictation)` returns a record of `defineAction`s; `(app)/+layout.svelte` builds it and puts it in context | Keeps the AGENTS.md rule that only the layout imports `dictation.svelte.ts` |
| Action helpers | 1 | New `@epicenter/app/action` export | The root export is not browser-safe (see Research) |
| Runner | 2 | One web-safe function split from `callAction`; Whispering's `run` wraps it | One input check and one answer shape for serve and Whispering |
| Palette forms | 2 | Built from the action's input schema; no new metadata on `defineAction` | string → `Input`, number → `Input type=number`, boolean → `Switch`, `anyOf` of consts → `Select`; label is the key, help is `description` |
| An action with no input | 2 | Runs on select | The palette's common case is one keystroke |
| Hold-to-talk | 2 | Stays in `dictation.press` | A key down and a key up with a slip rule is not one call |
| Command syntax | 2 | `whispering <action> ['<json>']`; input is one JSON object; no flags made from fields | Mirrors `epicenter <app> <action> [<input>]`; one input syntax; the client knows no schema |
| `whispering` alone | 2 | Opens the app, as today | Unchanged for people |
| Transport | 3 | JSON lines over a socket file in a per-user 0700 folder | Two-way, cancellable, unreachable from websites and other users; constraint: the only client is our binary |
| HTTP | 3 | Refused | No client we do not ship needs it. Reopen if a caller must stream audio in; the frames stay the same |
| MCP | 3 | Refused for Whispering | Agents can run the command; the shell permission prompt is a useful gate for a microphone. Reopen when an agent without a shell needs Whispering and going through an Epicenter will not do |
| A TCP port | 3 | Refused | A website could reach it; the actions control a microphone and typing |
| App not running | 1 (to verify) | The client starts it hidden through LaunchServices (`open -gj -b <bundle id> --args --hidden`), retries for a few seconds, then answers `NotStarted` | Exec'ing the binary may attribute Microphone and Accessibility grants to the terminal; verify on macOS |
| `transcribe-file` | 2 | Moves into the app as an action; the headless path in `cli.rs` is deleted after the switch | One path; the dictionary and cleanup apply |
| Paths in input | 3 | Absolute only, refused by the field's pattern | The pipe cannot tell a path field from text, and the app's working folder is not the caller's |
| Settings | 3 | One `set` action whose input is every key of `data/settings.ts` `SCHEMA`, all optional | The schema is already one flat typebox object; one action instead of forty |
| Dictation methods | 2 | Return Results; toasts move to the screen callers | A caller outside the page needs an answer to wait on |
| Recording from the command | 3 | Allowed | No MCP, so the agent's shell prompt gates it; the pill always shows. Reverses the BACKLOG refusal |
| Browser build | 2 | Same actions, runner, and palette; no command | An action that needs the desktop answers its own named error through its `platform/` contract |
| Platforms | 3 | macOS and Linux first; Windows named pipe later | tokio's `UnixListener` is not on Windows |

### What each answer means

- `toggle-recording` answers once the take state changed: `{"recording": true}`
  when the microphone opened, or `{"recording": false, "id": ...}` once the take
  is saved. Transcription after that is not part of the call.
- Errors are made in three places only: the command (`NotStarted` when nothing
  listens, `Unreachable` when the app closed without answering), the runner
  (`NotStarted` for an unknown action or bad input, `Threw`), and the action
  (its own named errors, with `fix` when there is one).
- A person is told in three places, all in the layout: `showAnswer` for a
  call's answer, the `outcome()` effect for what became of a take after the
  call returned, and the `onNotice` listener for what no caller waits on (the
  microphone ending a take, work after an answer failing). Warnings are not
  an `Outcome` kind, since one would replace the take's outcome. An outside
  call is never toasted; its caller reads stderr.
- TypeBox's `Compile` checks `Environment.CanEvaluate()` and falls back to a
  dynamic check, so input checks work under the page's `script-src 'self'`.

### Action safety

These rules hold for every action the command can reach:

- No action returns a secret. Report "key set", never the key.
- No action types caller-supplied text into the front app. `transcribe-file`
  returns text and does not paste.
- An action that opens the microphone shows the pill.
- One setting turns outside calls off: Rust does not bind the socket.

## Architecture

### One call, end to end

```txt
1. whispering transcribe-file '{"path":"/abs/reply.m4a"}'
     cli.rs sees a bare first word: it is a call, not the app.
2. Connect to <socket>. Nothing listening:
     open -gj -b <bundle id> --args --hidden, retry with backoff (about 5 s),
     then print the NotStarted message and exit 2.
3. Write one line: {"action":"transcribe-file","input":{"path":"/abs/reply.m4a"}}
4. Rust (app): accept, give the connection an id, emit
     {id, line} to the main window only (not the pill's).
5. Page: parse the line, run(action, input, {onUpdate, signal}).
     onUpdate -> invoke outside_line(id, '{"update":...}')
     answer   -> invoke outside_line(id, '{"answer":{...}}'); outside_end(id)
6. Client: update lines to stderr; the answer's data to stdout
     (a string as is, anything else as JSON); exit 0, 1, or 2.
Ctrl-C: the client closes; Rust emits {id, closed}; the page aborts that signal.
```

### What each piece knows

| Piece | Knows | Rough size |
| --- | --- | --- |
| `src/lib/actions.ts` | every action, its fields, its rules | grows with actions |
| `src/lib/run.ts` | find, check, run, answer | ~40 lines over the shared function |
| Palette + `ActionForm.svelte` | the listing, fields to controls | ~200 lines |
| `src/lib/platform/outside/` | listen to Rust's events, answer through two commands; `browser.ts` does nothing | ~60 lines |
| Rust listener (`src-tauri/src/outside.rs`) | connections and lines | ~80 lines |
| Rust client (`cli.rs`) | connect, start the app, copy lines, exit code | ~80 lines |

## Implementation plan

Build, prove, remove: the headless `--transcribe-file` stays until its one
caller has moved to the new command.

### Phase 1: one list, one runner, a palette (no outside calls)

Order matters: an action can only answer once dictation returns Results, and
dictation cannot call a runner built from itself, so the shortcut map moves to
the layout.

- [x] **1.1** `packages/app`: new web-safe `src/run.ts` with `runAction(found,
      input, options)` holding `inputProblem`, the run, and `answerOf`;
      `command/run.ts` `callAction` keeps lookup, program problem, and the log,
      then calls it; `schedules.ts` imports `inputProblem` from it; `./action`
      export. Existing tests pass unchanged.
- [x] **1.2** Dictation's `start`, `stop`, `cancel`, `listen`, `unlisten` return
      Results. A failure carries its fix as data (`fix: {label, href}`), which
      replaces the `openSettings` special cases.
- [x] **1.3** `dictation.svelte.ts` tells a person nothing: no `svelte-sonner`,
      `toast-on-error`, or `$app/navigation` import. The layout renders answers
      (`perform` = `run` + `showAnswer`) and one `$effect` on `outcome()` renders
      what happens after a call returned. `Outcome` gains what the removed
      toasts carried (no speech, not cleaned up with the original, mid-take
      warnings).
- [x] **1.4** `src/lib/actions.ts` (`toggle-recording`, `cancel-recording`,
      `toggle-hands-free`, `copy-latest`) and `src/lib/run.ts`
      (`createRun(actions)`, unknown name answers `NotStarted` with
      `next: 'whispering actions'`); the layout builds both and puts `perform`
      in context.
- [x] **1.5** The layout's shortcut map replaces `press`: `hold` goes to
      `dictation.hold(down)`, the rest to `perform(SHORTCUT[name])`. Merge the
      `'button'` and `'shortcut'` triggers; no reader tells them apart.
- [x] **1.6** Screens and the pill call `perform`; `DictationView` becomes
      read-only plus `dismiss`; `PillAction` becomes a call; update the
      preview page's made-up view.
- [x] **1.7** ⌘K palette with `Command.Dialog` listing every action; no-input
      actions run on select.
- [x] **1.8** README Code layout and Decisions; AGENTS.md (the shortcut map
      lives in the layout; dictation tells a person nothing).

### Phase 2: actions that answer

- [x] **2.1** Split `transcribe` into `textOf(source, settings)` (hints,
      transcribe, replace, cleanup) and delivery. `transcribe(id)` is `textOf`
      plus save and deliver; `transcribe-file` is `textOf` alone, so an outside
      call can never copy or paste.
- [x] **2.2** `ActionForm.svelte`; the palette opens it for an action with input.
- [x] **2.3** `set` over `settings.ts` `SCHEMA` (export it; make every key
      optional in the action's input; cover the `X | null` settings
      `microphone` and `recordings.keepDays`). It writes through the settings
      mutation in `queries.ts` so screens refresh, and makes the same shortcut
      check the Shortcuts screen makes.
- [x] **2.4** `transcribe-file` as an action: read a path, transcribe with the
      chosen model, apply the dictionary and cleanup, return text. Rust's
      transcribe commands take an `AudioSource` (`audio.rs`), which refuses
      a relative path or a file not named as audio; the action's input
      refuses a relative path before anything runs.

### Phase 3: the command reaches the runner (macOS)

- [ ] **3.1** `src-tauri/src/outside.rs`: bind the socket in setup, unlink a stale
      one, emit lines to the main window, `outside_line` and `outside_end`
      commands, close notice. Skip binding when the setting is off.
- [ ] **3.2** `platform/outside/` contract, `native.ts`, `browser.ts`.
- [ ] **3.3** `cli.rs`: a bare first word is a call; `whispering actions` lists;
      start the app hidden when nothing listens; exit codes.
- [ ] **3.4** Verify with `nc -U <socket>` and from a terminal.

### Phase 4: one path

- [ ] **4.1** Move the Epicenter voice-reply caller to
      `whispering transcribe-file '{"path":...}'`.
- [ ] **4.2** Delete `--transcribe-file`, `data_dir`, `chosen_model`,
      `DEFAULT_MODEL` and their tests from `cli.rs`.
- [ ] **4.3** README Decisions, BACKLOG "Whispering as a transcription engine",
      and a proposed `docs/history.md` entry for the owner (recording from the
      command allowed; a socket instead of a port; MCP refused), then delete
      this spec.

### Later

- Linux socket path (`$XDG_RUNTIME_DIR`) and Windows named pipe.
- Updates for long actions (`transcribe-file` stages).

## Edge cases

### The page reloads during a call

1. A call is under way; the window reloads.
2. Rust holds the connection; the page that would answer is gone.
3. Rust closes every open connection when the page announces it is ready
   again. The client reads a close without an answer as `Unreachable` and
   exits 1. Rust writes no frame of its own.

### A call arrives before the page is ready

1. The app was just started hidden.
2. Rust queues lines until the page announces ready.
3. The call runs; the client's retry window covers the start-up.

### Two calls at once, or a call during a take

1. `toggle-recording` arrives while a take is under way.
2. The action does what the button does then. Each action answers "busy" the
   same way a shortcut does today.

### Two outcomes in one tick

1. Two takes finish almost together.
2. The layout's `outcome()` effect runs once and shows only the latest.
3. Accepted for now; a notice-style listener for outcomes would fix it.

### An old app and a new command

1. Whispering updated on disk; the old version still runs.
2. An action the old page does not know answers `NotStarted` with its name.
3. See Open questions for a version line.

### A relative path

1. `whispering transcribe-file '{"path":"reply.m4a"}'`.
2. The pipe does not know which field is a path, and the app's working folder is
   not the terminal's, so a path field requires an absolute path: its schema
   pattern refuses a relative one, and the call answers `NotStarted` before it runs.

### The socket path is too long

macOS limits a socket path to 104 bytes. Use `$TMPDIR/<identifier>/` with a short
file name, and fail with a clear message if it is still too long.

## Open questions

1. **Is the listing a reserved word or an action?**
   - (a) `whispering actions` is a reserved word, like `epicenter <app>`;
     (b) an action named `actions`.
   - **Recommendation**: (a). The listing is about the command, not the app.

2. **Version skew.**
   - (a) The request line carries the client's version, and a mismatch answers
     "restart Whispering"; (b) nothing, and an unknown action is enough.
   - **Recommendation**: (b) until a skew bug appears.

3. **Dynamic choices in forms.** The model and microphone are chosen from lists
   known only at run time, and `field.select` is static.
   - **Recommendation**: a text box in the generic form, and keep the
     Settings screen's own pickers. Revisit if fields gain dynamic choices.

4. **Does the hidden-start work with the macOS grants?** Verify in Phase 3
   before relying on it. If not, the client exits 2 with "Open Whispering
   first".

## Success criteria

- [ ] ⌘K lists every action; a no-input action runs on Enter; an action with
      input opens a form built from its fields.
- [ ] `whispering actions` lists the same actions.
- [ ] `whispering transcribe-file '{"path":...}'` prints the same text a take
      in the app would save, with the dictionary and cleanup applied.
- [ ] `whispering set '{...}'` changes a setting and the Settings screen shows
      it without a reload.
- [ ] Ctrl-C during a call aborts the action.
- [ ] Nothing listens on a TCP port (`lsof -iTCP -sTCP:LISTEN -p <pid>` is empty).
- [ ] `cli.rs` holds no settings reading or default model.
- [ ] `bun run --filter @epicenter/whispering test`, `cargo test`, and
      `@epicenter/app` tests pass.

## References

- `apps/whispering/src/lib/dictation.svelte.ts` - the methods that become actions
- `apps/whispering/src/lib/data/settings.ts` - `SCHEMA`, the input of `set`
- `apps/whispering/src-tauri/src/main.rs` - setup, single-instance callback
- `apps/whispering/src-tauri/src/cli.rs` - becomes the client
- `apps/whispering/src-tauri/src/local.rs` - needs a transcribe-a-path command
- `apps/whispering/AGENTS.md` - the layout-imports-dictation rule
- `packages/app/src/action.ts`, `field.ts`, `answer.ts`, `call.ts` - shared contract
- `packages/app/src/command/run.ts` - `callAction`, to split
- `packages/app/package.json` - exports
- `packages/ui/src/command/` - palette components
- `BACKLOG.md` "Whispering as a transcription engine" - refusals this reverses
