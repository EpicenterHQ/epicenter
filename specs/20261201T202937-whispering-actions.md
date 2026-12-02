# Whispering actions: one list for the screens, the palette, and the command

**Date**: 2026-12-01
**Status**: Draft
**Owner**: Braden
**Branch**: whispering-actions-spec

## One sentence

Every Whispering action is defined once in the page with `defineAction`, and the screens, a ⌘K palette, the global shortcuts, and `whispering <action> '<json>'` all run it through one runner inside the running app.

## How to read this spec

```txt
Read first:          One sentence, What it is like, Before this work, Target shape,
                     Implementation plan, Success criteria
Read to change it:   Design decisions, Rejected alternatives, Edge cases
Open:                Open questions
```

## What it is like

You press ⌘K in Whispering and type "copy". "Copy latest transcript" runs as you
press Enter. You type "transcribe a file", and the palette shows a form with one
text box, `path`. Submitting runs it, and the transcript shows in the palette
in place of the form, with a Copy button.

With Whispering open, in a terminal:

```bash
$ whispering actions
[
  {
    "name": "toggle-recording",
    "description": "Start a take, or stop the one under way",
    "input": { "type": "object", "properties": {}, "required": [], "additionalProperties": false }
  },
  ...
]

$ whispering transcribe-file '{"path":"/Users/me/reply.m4a"}'
Thanks, I'll send it over tonight.

$ whispering set '{"transcription.local.model":"handy-computer/whisper-small-gguf@main/…"}'
$
```

Data prints as `epicenter` prints it: text as it is, anything else as JSON,
and `null` as nothing.

The Settings screen shows the new model at once, because the same action ran.
File transcription gets the dictionary and cleanup a take in the app gets.
The Epicenter voice reply uses Handy. Adding an action to `actions.ts` makes
it a palette entry and a command at once.

## Before this work

Behaviour lived in the page (`apps/whispering/src/lib/dictation.svelte.ts`,
692 lines; `data/`; `cleanup.ts`). Its methods returned nothing and reported by
toast:

```ts
// apps/whispering/src/lib/dictation.svelte.ts:632-678
toggle(trigger: Trigger = 'button') { ... return void start(trigger); ... },
press(name: ShortcutName, down: boolean) { ... },   // what each shortcut does
cancel: () => void cancel(),
transcribe: (id: string) => void transcribe(id),
```

The terminal had a separate path (merged in #2828).
`whispering --transcribe-file <path>` ran the engine headless, read
`settings.json` itself, kept its own copy of the default model, and skipped
the dictionary and cleanup.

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
                     run(name, input)  -> {data, error}
        +----------+----------+-----------+-------------------------+
     Screens    Palette ⌘K  Shortcuts   outside calls (page bridge)
                (forms from                    ^
                 the fields)                   | one JSON line each way
                                     Rust: socket file in a 0700 folder,
                                     open only while the page listens;
                                     moves lines, reads none of them
                                               ^
                                     whispering <action> '<json>'
                                     (scripts, agents, an Epicenter action)
```

Three invariants hold the shape together:

1. **One connection is one call.** The client writes one line,
   `{"action": ..., "input": ...}`. The app answers with one line,
   `{"answer": {data, error}}`, and closes. A caller that leaves early
   changes nothing: the action runs to its end and its answer is dropped.
2. **Rust moves lines; the page gives them meaning.** The app's Rust parses
   no line and writes none of its own. The client makes the request line
   from its two arguments, and reads `answer` from the line that comes back
   to print it and choose an exit code.
3. **The frame is Epicenter's.** The answer uses the shape in
   `packages/app/src/answer.ts`, and the exit codes match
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
| App launch | 2 | Launching the binary without a bare first word opens the app | The system can pass `-psn_…` on macOS or `--hidden` at login |
| Transport | 3 | JSON lines over `run/a.sock` in the app's data directory, with `run` set to 0700 | Two-way, unreachable from websites and other users. macOS can clear an idle socket from its temporary folder while the app is open |
| HTTP | 3 | Refused | No client we do not ship needs it. Reopen if a caller must stream audio in; the frames stay the same |
| MCP | 3 | Refused for Whispering | Agents can run the command; the shell permission prompt is a useful gate for a microphone. Reopen when an agent without a shell needs Whispering and going through an Epicenter will not do |
| A TCP port | 3 | Refused | A website could reach it; the actions control a microphone and typing |
| App not running | 1 | The client tries one connection and exits 2 if the socket is missing or refuses it | A hidden start from the terminal could make macOS attribute microphone and paste permissions to the terminal |
| `transcribe-file` | 2 | Runs as an action in the open app | The action uses the same dictionary and cleanup as dictation |
| Paths in input | 3 | Absolute only, refused by the field's pattern | The pipe cannot tell a path field from text, and the app's working folder is not the caller's |
| Settings | 3 | One `set` action whose input is every key of `data/settings.ts` `SCHEMA` but the shortcuts, all optional | The schema is already one flat typebox object; one action instead of forty |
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
  (its own named errors, with `fix` when there is one). The command prints
  the message and `next`; `fix` is a link in the window, for its toasts.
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
- Quitting Whispering turns outside calls off: no socket exists.

## Architecture

### One call, end to end

```txt
1. whispering transcribe-file '{"path":"/abs/reply.m4a"}'
     cli.rs sees a bare first word: it is a call, not the app. It exits
     before the single-instance plugin or the Tauri builder runs.
2. Parse the input argument. Invalid JSON exits 2.
3. Connect once to <app data dir>/run/a.sock. Refused or missing:
     Whispering is not open. Open Whispering, then run this again.
     Exit 2. On success, write one line:
     {"action":"transcribe-file","input":{"path":"/abs/reply.m4a"}}
4. Rust (app): accept, read one line (at most 1 MiB, UTF-8), give the call
     an id, and send {id, line} down the channel of the page that listens
     now. The pill's window has no such channel.
5. Page (run.ts `call`): parse the line, run(action, input), then
     invoke outside_send(id, '{"answer":{...}}').
     Rust writes that line and closes the connection.
6. Client: the answer's data to stdout (text as it is, anything else as
     JSON, null as nothing); an error's message and its `next` as
     `Run: ...` to stderr; exit 0, 1, or 2.
Ctrl-C: the client's end closes and nothing else happens. The action runs
     to its end, and Rust's write of its answer fails quietly.
```

### What each piece knows

| Piece | Knows | Rough size |
| --- | --- | --- |
| `src/lib/actions.ts` | every action, its fields, its rules | grows with actions |
| `src/lib/run.ts` | find, check, run, answer; `call` reads a request line and answers one; the `actions` listing | ~110 lines over the shared function |
| Palette + `ActionForm.svelte` | the listing, fields to controls, an answer shown in place of the form | ~330 lines |
| `src/lib/platform/outside/` | one channel from Rust, one command back; `browser.ts` does nothing | ~50 lines |
| Rust listener (`src-tauri/src/outside.rs`) | the socket path, connections and lines | ~200 lines, plus tests |
| Rust client (`cli.rs`) | connect once, copy lines, exit code | ~150 lines |

## Implementation plan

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

- [x] **2.1** `textOf(path)` answers a file's text as a string. It and
      `transcribe(id)` are two sequences over the same steps (hints,
      transcribe, replace, cleanup); neither is built from the other.
      `transcribe` saves and delivers between and after the steps, and
      `transcribe-file` is `textOf` alone, so an outside call can never copy
      or paste.
- [x] **2.2** `ActionForm.svelte`; the palette opens it for an action with input.
- [x] **2.3** `set` over `settings.ts` `SCHEMA` (export it; make every key
      optional in the action's input; cover the `X | null` settings
      `microphone` and `recordings.keepDays`). It writes through the settings
      mutation in `queries.ts` so screens refresh. It takes no `shortcut.*`
      key: the runner refuses one as a key the action does not take, and the
      action's description points to the Shortcuts screen.
- [x] **2.4** `transcribe-file` as an action: read a path, transcribe with the
      chosen model, apply the dictionary and cleanup, return text. Rust's
      transcribe commands take an `AudioSource` (`audio.rs`), which refuses
      a relative path or a file not named as audio; the action's input
      refuses a relative path before anything runs.

### Phase 3: the command reaches the runner (macOS)

The listener binds when the page asks, not at startup. That removed the
queue of lines for a page that is not ready, and the "page is ready"
announcement: the socket existing means a page can answer.

Invariants of the final shape:

1. The socket exists exactly while the main window's page listens: bound
   when the page asks, gone when that window starts loading a page
   (`Builder::on_page_load`, `Started`) or the app exits.
2. One connection is one request line in and one answer line out, then the
   app closes it.
3. Rust moves lines and neither reads nor writes one of its own.
4. Every request line handed to the page ends in exactly one answer line,
   and `call` never rejects. A line that is not `{"action": name, ...}`
   answers `NotStarted`.
5. A caller leaving changes nothing: the action runs to its end and its
   answer is dropped.
6. A line goes to the page that listens now: no stale channel, no page id.
7. Screens, the pill and the shortcuts run an action by name alone; input
   arrives through `call` or the palette's form.
8. No action reachable from outside types, pastes, or copies text the
   caller supplied.
9. A path is absolute and names an audio file, and Rust reads it.
10. Dictation tells a person nothing; the layout makes every toast, and an
    outside call is never toasted.
11. The client knows no action, connects once, and never starts the app.

- [x] **3.1** `src-tauri/src/outside.rs`: `outside_listen(events)` sets the
      app data directory's `run` folder to 0700, unlinks a socket left
      behind, binds `a.sock`, and sends each call down the channel of the
      page that listens now; `outside_send(id, line)` writes the answer and
      closes; a page load stops listening and closes its calls unanswered.
- [x] **3.2** `platform/outside/` contract, `native.ts`, `browser.ts`; the
      layout listens as it mounts, with `call` from `run.ts` as the
      answerer. An outside call is never toasted.
- [x] **3.3** `cli.rs`: a bare first word is a call. The client tries once
      and exits 2 when the socket is missing or refuses the connection.
      `actions` is a reserved word the page answers with the listing as
      data, so the client sends it like any call and knows nothing about it.
- [x] **3.4** Verify with `nc -U <socket>` and from a terminal against the
      dev app: calls, the listing, `set`, a shortcut key (refused), a
      relative path (exit 2), the app closed (exit 2 without a launch), and
      no TCP listener.

### Phase 4: one path

- [x] **4.1** No caller: the Epicenter voice reply calls Handy, not Whispering.
- [x] **4.2** Delete `--transcribe-file`, `chosen_model`, `DEFAULT_MODEL`
      and their tests. Move `data_dir` from `cli.rs` to `outside.rs` so the
      app and client share the socket path.
- [x] **4.3** Update README Decisions and BACKLOG "Whispering as a
      transcription engine." Draft the history entry in the handoff.
- [ ] The owner deletes this spec after a live check.

### Later

- Linux: the listener and client are untested. The socket path is
  `$XDG_DATA_HOME/<identifier>/run/a.sock`, with `~/.local/share` as the
  fallback.
- Windows named pipe. Today the command says it cannot call on Windows and
  exits 2, and the app listens to nothing.

## Edge cases

### The page reloads during a call

1. A call is under way; the window reloads.
2. Tauri tells Rust the main window started loading a page. Rust removes
   the socket and drops every call under way, which closes each connection.
3. The client reads a close without an answer as "it may have run" and
   exits 1. Rust writes no frame of its own.
4. The new page listens as its layout mounts, and the socket is back.
   A command run in between exits 2. Run it again once the page is ready.

### A call arrives before the page is ready

1. The app has opened and the page is still loading.
2. The socket is missing, so the command exits 2.
3. Run the command again once the page is ready.

### Whispering did not stop cleanly

1. The app is killed; its socket file is left behind.
2. A connection to it is refused, so the command exits 2.
3. The next listen unlinks the file and binds again. The single-instance
   plugin makes that app the only one running.

### A caller leaves before the answer

1. Ctrl-C, or `echo '{"action":"copy-latest"}' | nc -U <socket>` with a
   `nc` that leaves when its input ends.
2. The page is not told. The action runs to its end.
3. Rust writes the answer to a connection nobody reads, and the write fails
   quietly. A caller that only closed its writing side still gets the answer.

### A request line is too long, or is not a call

1. A line over 1 MiB, or one that is not UTF-8, closes the connection with
   no answer. The command reports that as exit 1, "may have run", though it
   never ran. Accepted.
2. A line that is not JSON, or has no `action` name, answers `NotStarted`
   (exit 2), as an unknown action does.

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
2. If the old app listens at the former socket path, the command exits 2.
   Quit and reopen Whispering to run the updated app.
3. If the two versions share a socket path, an action the old page does not
   know answers `NotStarted` with its name. See Open questions for a version
   line.

### A relative path

1. `whispering transcribe-file '{"path":"reply.m4a"}'`.
2. The pipe does not know which field is a path, and the app's working folder is
   not the terminal's, so a path field requires an absolute path: its schema
   pattern refuses a relative one, and the call answers `NotStarted` before it runs.

## Decided

Each of these was built or considered, then refused. A later need rebuilds
it as described.

- **Updates before the answer, and cancel.** Refused: no action reports
  progress, and stopping an action when its caller left made
  `echo ... | nc -U` cancel its own call. Rebuild: the answer keeps its
  `{"answer": ...}` wrapper so `{"update": ...}` lines can come before it.
  `outside_send` gains a flag for the last line, the oneshot in `outside.rs`
  becomes a channel, `call` passes `onUpdate` to `runAction`, and the
  client prints update lines to stderr. For cancel, Rust watches the
  caller's read side and tells the page, which aborts a signal per call.
- **`outside.enabled`.** Refused: quitting the app already closes the
  socket, and the setting needed `outside_stop`, a permission, and a page
  id so a stale page could not stop a newer one. Rebuild: the setting, an
  effect in the layout that listens while it is on, and a stop command
  that names the channel it stops.
- **`set` changing a shortcut.** Refused: it needed the chord check the
  Shortcuts screen makes as a key is pressed, written a second time for
  text. Rebuild: export one `isShortcut(keys)` from `shortcut.ts` that
  `shortcutOf` and `set` both use, and put the keys back in the input.
- **`transcribe-file` answering `{text, notCleaned, original}`.** Refused:
  callers want the words. It answers a string, empty when no speech was
  heard. Rebuild: answer an object again; a caller reads `.text`.
- **The command printing an error's `fix`.** Refused: it is a link inside
  the window. `fix` stays in the answer for the window's toasts.
- **`whispering actions` as a table of text.** Refused: the page formatted
  text for one client. It answers the listing as data and the client
  prints JSON. Rebuild: format in the client, from the same data.
- **A socket path length check.** Refused: bind and connect already say
  when a path is too long.
- **Lossy UTF-8.** Refused: a line that is not UTF-8 closes unanswered.
- **A Windows path in `transcribe-file`.** Refused: there is no Windows
  command yet. Rebuild with the named pipe: widen `ABSOLUTE_PATH`.
- **A result view for an action with no input.** Refused for now: such an
  action runs as it is chosen and the palette closes. The palette shows an
  answer only in place of a form.

## Open questions

1. **Is the listing a reserved word or an action?**
   - (a) `whispering actions` is a reserved word, like `epicenter <app>`;
     (b) an action named `actions`.
   - **Recommendation**: (a). The listing is about the command, not the app.
   - **Built**: (a). `call` in `run.ts` answers the word `actions` with the
     listing as data: each action's name, description and input schema. The
     client sends it like any call and prints JSON.

2. **Version skew.**
   - (a) The request line carries the client's version, and a mismatch answers
     "restart Whispering"; (b) nothing, and an unknown action is enough.
   - **Recommendation**: (b) until a skew bug appears.

3. **Dynamic choices in forms.** The model and microphone are chosen from lists
   known only at run time, and `field.select` is static.
   - **Recommendation**: a text box in the generic form, and keep the
     Settings screen's own pickers. Revisit if fields gain dynamic choices.

4. **Should an action command start the app hidden?** Refused. Whispering
   must already be open. macOS may attribute microphone and paste
   permissions to the terminal when it launches the app.

5. **Can temporary-folder cleanup take the socket?** The socket moved to
   `run/a.sock` in the app's data directory. macOS can clear idle files from
   its temporary folder after about three days.

6. **Should `transcribe-file` answer the text alone?** Yes. It answers a
   string, and the command prints the words.

## Success criteria

- [ ] ⌘K lists every action; a no-input action runs on Enter; an action with
      input opens a form built from its fields.
- [ ] `whispering actions` lists the same actions, as JSON.
- [ ] `whispering transcribe-file '{"path":...}'` prints the same text a take
      in the app would save, with the dictionary and cleanup applied.
- [ ] `whispering set '{...}'` changes a setting and the Settings screen shows
      it without a reload.
- [ ] An action run from a palette form shows its answer in the palette.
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
