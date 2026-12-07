# Backlog

Outcomes this repository still owes, and nothing else. A package's
not-yet-built list lives in its README; the owner's personal apps keep theirs
in their own Epicenter.

Recording an outcome does not schedule or authorize it. Remove an entry when
its outcome is done, keeping any unfinished scope. Before starting one, check
current code and dirty work: several chats share this checkout.

## Whispering

### Ship Whispering 8

- Desired result: The rewrite
  ([#2774](https://github.com/EpicenterHQ/epicenter/pull/2774)) is released
  as Whispering 8 and a person who installs it stays current. Its identifier
  is `so.epicenter.whispering`, so it is a new app to the system: a
  Whispering 7 install does not update into it, and 8 needs its own update
  feed from its first release.
- Must still hold, each checked by hand: a failed key save leaves one
  recoverable row; unsaved transcript edits survive a failed save; an
  interrupted native recording releases the microphone and is finished when
  the app opens again; a recording shows where its audio and transcript live.
- Owed, each its own pull request:
  - Updates: the app finds, downloads and installs a newer release, with
    signing and a release workflow. Nothing exists yet.
  - A menu-bar icon with Show, Record and Quit, so closing the window is safe
    on every platform. Today a Mac hides the window to the Dock and other
    platforms quit.
  - Windows and Linux: the media pause and paste code for them has never been
    compiled in the rewrite, the pill's window is untried there, and the
    transcribe.cpp runtime libraries that `build.rs` stages are not bundled
    as resources.
  - One place for failures: where every user action finishes, the app shows
    the message and records a line in a log file in its own folder (time,
    what was being done, the error's name and message; never transcript text
    or a key), capped in size. A window-level handler records failures that
    shared code hands up with `reportError`. Settings has a button to copy
    the file. Features and screens return errors and call neither `toast`
    nor a logger.
  - Launch at login through `SMAppService` on a Mac. The login item records
    the program's path today, which breaks when the app moves.

### Hands-free, rebuilt on the Rust-owned take

- Desired result: Dictation starts when a person speaks and ends after a
  pause, without a key. Removed in
  [#2840](https://github.com/EpicenterHQ/epicenter/pull/2840) so the take
  could move into Rust first; git history keeps the old `listen.rs`
  (earshot voice detection) and its page state.
- Built after Rust owns the take: voice detection is a second producer of
  finished takes into the same queue, so it needs no page state. Revisit the
  whole-session clipboard and the short-phrase floor rather than restoring
  them.

### A browser version, if one is wanted again

- Removed in [#2841](https://github.com/EpicenterHQ/epicenter/pull/2841):
  every platform service had a browser twin. The old deployment at
  whispering.epicenter.so still serves the last browser build, unchanged.
- If it returns, it runs the Rust core compiled to WebAssembly with browser
  ports (MediaRecorder, fetch, browser storage, clipboard), with no paste,
  pill, global shortcuts or command.

### Text while speaking

- Desired result: Words appear as they are said, in the way Handy does it,
  designed before it is built: where partial text shows, what the dictionary
  and cleanup do with text that arrives in pieces, and what a server that
  does not stream does.

### Whispering as a transcription engine

- Open Whispering, then run `whispering transcribe-file '{"path":"/full/path/to/audio.m4a"}'`.
  The action uses the app's selected model or server, applies the dictionary
  and any configured cleanup, and prints the text alone. The command
  exits 2 if it cannot reach the app because the socket is missing or
  refuses the connection.
- An Epicenter action can run the command by its full path. The Epicenter
  voice reply uses Handy today.
- The command also runs recording actions. Whispering shows the recording
  pill.
- Refused: a folder picker and a background server for an Epicenter to call.
- Set aside, not refused: a Whispering app to copy into an Epicenter, and
  Whispering sending each finished recording to one.
- Set aside, not refused: transcribing a file from Home, chosen in the
  system's file picker. The palette's typed-path form was removed, so
  today only the command transcribes a file.
- Owed: the command on Linux is built but untested. Its socket is
  `$XDG_DATA_HOME/<identifier>/run/a.sock`, or under `~/.local/share`.
  Windows needs a named pipe; today the command says it cannot call there
  and exits 2.
- Later, when a bug shows the need: the request line carries the command's
  version, so an app older than the command says to restart it. Today an
  action the app lacks answers "no action" with exit 2.
- Later: a palette form chooses a model or microphone from the live list,
  as the Settings screens do; the generic form takes them as text.

### Dictation into other apps

- Built in the rewrite: dictation starts from any app, a floating pill shows
  it working, and a paste that cannot land leaves the text on the clipboard
  and says so.
- Owed: paste only when the app that was in front when the take ended is
  still in front. A take that waits its turn can paste into whatever window
  is in front by then.
- Later: a spoken instruction may revise selected text or use chosen screen
  content, always previewed before it acts.

## Operations

### Take down the retired hosted API

- Desired result: Nothing still serves `api.epicenter.so`, and the people who
  used it have their data and any paid balance handled.
- Grounding: The retirement removed the code and the deploy step, which stops republishing but takes nothing down.
  The live Worker, its Postgres database, its Infisical secrets, Autumn
  billing, OAuth client rows, and account data stay as they were. Account
  deletion was never automated.
- Revisit when: Before anything else reuses the domain, or when the owner
  decides how to close paid plans and credit balances. This entry does not
  authorize production changes.

### Build the website up from its landing page

- Desired result: epicenter.so has one publisher, and every page earns its
  place. The site was cut to a homepage and `/whispering/`.
- Owed:
  - Whispering 7.11.0 stops sending usage events: the owner deletes its app in
    the Aptabase dashboard. Whispering 8 has no analytics.
  - Unknown names under epicenter.so, such as `proxy.` and `cdn.`, answer
    from Cloudflare instead of failing to resolve, though the zone has no
    record for them. Likely a leftover route from the retired hosted API; see
    that entry.
  - `/whispering/` describes Whispering 8 when it ships.
- Think about, with nothing promised: a page that shows how to build a first
  app, real apps people have made, and a place for writing.

### Finish the logging cleanup

- Desired result: A program has one place that writes its record and nothing
  else logs, as the [logging skill](.agents/skills/logging/SKILL.md) says.
- Grounding, on 2026-12-07: `packages/core` follows the rule: serve logs
  each action call once.
  Whispering has no such place yet: see the rewrite entry. `reportError` in
  Bun reaches `uncaughtException` when a handler is installed and the process
  carries on. With none, Bun finishes the current turn and exits 1, so a
  program that uses shared code must install one; `bun test` fails the test
  that reported. In a webview it prints like any uncaught error.

### Triage the open pull requests against the current code

- Desired result: Each open pull request is merged, rebuilt, or closed with a
  note, and community ideas worth keeping survive the closing.
- Grounding: On 2026-11-17, 68 pull requests were open. A branch review found
  most of them change code that `main` no longer has (the retired Folder product
  and the old Whispering source). Six community Whispering pull requests hold
  ideas worth keeping or rebuilding, though their code is out of date: #2515
  (Silero VAD tuning in settings), #2486 (Linux Super-key shortcuts), #2475
  (working tray icon, menu-bar-only mode), #2495 (quick-release push-to-talk),
  #2453 (audio compression on by default), and #2314 (WebKit hardware
  acceleration off under remote displays). Whispering supports hold-to-talk
  through `shortcut.hold`. The current source does not mention VAD or
  compression.
- Revisit when: A Whispering pass, or before closing stale pull requests. Close
  nothing on the strength of this entry alone; a community pull request gets a
  comment that says what happened to its idea.
