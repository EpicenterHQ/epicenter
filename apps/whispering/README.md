# Whispering

Press a shortcut in any app, speak, then press it again. Whispering
copies the text to your clipboard or pastes it where you’re typing.
You can dictate offline after downloading a local model. You can also
choose a transcription server and optionally have a chat model clean up
the text.

Whispering needs no account. Search your recordings in **History**.
To see the files on this computer, choose **Open folder** and open
`recordings/`. Each transcript is a Markdown file next to its audio.

## Run the desktop app

Run the desktop app from the repository root:

```bash
bun run --filter './packages/*' build
bun dev:whispering:desktop
```

Tauri loads its windows from Vite on port 1420 in development.
Opening that URL in a browser tab shows “Open Whispering in the desktop app.”
Run this way the app is no signed bundle, so macOS counts microphone access
against the terminal that started it: allow that terminal in System Settings >
Privacy & Security > Microphone.

## Control the microphone from a terminal

Use `whispering dictate` when your script needs words. Use the other four
commands when a shortcut or script just needs to control the microphone.

```bash
whispering start    # Start recording. A recording in progress continues.
whispering stop     # Stop and keep the recording.
whispering toggle   # Start when idle, or stop and keep the recording.
whispering cancel   # Stop and discard the recording.
whispering dictate  # Start a fresh recording and print its text.
```

All five commands use the running desktop app. Its window can be closed.
Run `whispering --help` without the app. With no arguments, `whispering`
opens the app. These examples use the binary built from this source tree.
The 7.11.0 download predates these commands.

For development, leave `bun dev:whispering:desktop` running. In a second
terminal at the repository root, put the same build on your path for
this shell and any scripts you launch from it.

```bash
export PATH="$PWD/target/debug:$PATH"
whispering --help
```

### Dictate into a program

Run this command, speak when the overlay shows the microphone is listening,
then stop with your recording shortcut, the overlay, or `whispering stop`
in another terminal. Each line becomes a Markdown bullet.

```bash
whispering dictate | sed 's/^/- /'
```

`dictate` waits for its own recording. It applies your usual transcription,
cleanup and dictionary settings. It prints just the final UTF-8 text to
stdout, with no added newline. It leaves the clipboard alone. Whispering
keeps the recording in History under the usual retention settings. A
successful command means you received the text, even if saving a History
file failed.

### Append a journal entry with Bun

Save this as `journal.ts` and run `bun journal.ts` from your journal folder.

```ts
import { appendFile } from "node:fs/promises";

const text = await Bun.$`whispering dictate`.text();
await appendFile("journal.md", text + "\n\n");
```

Say “Send the invoice by Friday” and stop. The script appends your words
and a blank line to `journal.md` in the current directory. Quotes, dollar
signs and line breaks go straight to the file. Cancel with Escape and Bun
throws on the nonzero exit before it opens the journal.

A pipe starts both programs even if dictation fails. For a script that
writes a file or sends a message, wait for success first. A shell script can check the exit status this way.

```bash
if text=$(whispering dictate); then
    printf '%s\n\n' "$text" >> journal.md
fi
```

### Send one dictation to Capture on another computer

Run both commands on the laptop where Whispering is open. Use the
trusted HTTPS address of your home. Check that `epicenter --help` lists
`--url` and `--stdin`, and that your home has a `capture` app with an
`add` action that takes `text`.

```bash
STUDIO=https://studio.example.ts.net:4747
epicenter --url "$STUDIO" capture
whispering dictate | epicenter --url "$STUDIO" capture add --stdin text
```

Speak, then stop as usual. The pipe carries the finished text to Epicenter.
`--stdin text` puts it in the action’s `text` field. The audio stays out
of the request. Capture trims surrounding whitespace. If you cancel,
Whispering prints nothing and Epicenter refuses the empty input.

A pipe starts both commands together. A consumer can receive some text
even if the producer later fails. For a shortcut that waits for Whispering
to succeed before contacting your home, save this as `capture.ts`.

```ts
const studio = Bun.argv[2];
if (!studio) throw new Error("Pass your Epicenter URL");

const words = await Bun.$`whispering dictate`.arrayBuffer();
const saved = await Bun.$`epicenter --url ${studio} capture add --stdin text < ${words}`.json();
console.log("Saved capture", saved.id);
```

```bash
bun capture.ts "$STUDIO"
```

Bun stops on a failed command. The script passes the words through stdin,
keeping them out of the command’s arguments.

Each successful call creates an independent capture. If the connection
drops before you see the ID, check Capture before running the script again.
There’s no automatic retry or ongoing sync with Whispering History.

See [The command and serve](../../packages/core/README.md#the-command-and-serve)
for the CLI’s connection rules.

### What scripts can rely on

- `start`, `stop`, `toggle` and `cancel` print one JSON line with `recording`
  and `id`. The ID identifies the active or just-kept recording. Stopping
  while idle or cancelling returns `{"id":null,"recording":false}`.
  `stop` returns after handing off the audio. The original `dictate` process
  receives the words when transcription finishes.
- Each control acts on the microphone at the time the app handles it.
  Wait for `start` to answer before sending `stop`. A delayed `toggle` can
  start a new take. To cancel only your own dictation, interrupt its
  process while listening. After stop, closing the caller leaves History
  processing in place.
- Exit 0 means success. Exit 2 means the action never began, including
  when the app is closed, the microphone is starting or stopping, or
  `dictate` finds another recording in progress. Other failures exit 1.
  Cancellation, silence, a reported microphone interruption, transcription
  failure or cleanup failure produce no transcript. Errors go to stderr.
- The CLI is tested on macOS. Linux is untested. Windows has no listener
  and returns 2 for recording commands.

## Choosing a local model

Home offers [Parakeet Unified](https://huggingface.co/handy-computer/parakeet-unified-en-0.6b-gguf)
for English dictation (731 MB). It shows words while you speak. If you
already chose a model, Whispering keeps using it.

For other languages, open **Settings → Transcription → This computer**
before downloading. Choose **Download**, then **Use** for the model you want.
Parakeet TDT v3 (485 MB) detects the language and transcribes when you stop.
[Nemotron Unified](https://huggingface.co/handy-computer/nemotron-labs-unified-asr-0.6b-gguf)
detects 25 languages and offers a live preview (740 MB).

With either Unified model, **Live transcription** shows the last few lines above the
recording controls. Lighter words can change as you speak. Turn it off in
**Settings → Transcription** to keep words off screen. The choice applies
to the next recording.

A short recording may end before words appear. If the computer is busy,
the preview can stop while recording continues. When you stop, Whispering
transcribes the whole recording, applies your cleanup settings and copies
the result once.

## Dictionary

In **Clean up**, enter one entry per line in **Dictionary on this device**.

```text
Epicenter
whisper ring -> Whispering
um ->
```

Only “Epicenter” goes to speech recognition as a suggested spelling.
Whispering replaces “whisper ring” with “Whispering” and removes “um”
on the device after optional cleanup. To suggest “Whispering” as well,
add it on its own line anywhere in the file.

This changes how existing dictionaries work. Arrow rules used to suggest
their right side to the models. Existing files stay untouched. Add the
spellings you want the recognizer to see. Cleanup receives the original
transcript and its instructions, with no dictionary attached.

## Connect a dictionary

In **Clean up**, enter your trusted Epicenter address under **Epicenter
dictionary** and choose **Connect**. Your Epicenter needs Whispering’s read
and save actions. Use HTTPS, or HTTP on loopback for a local server.
Only connect to a server you control. Its replacements can change what
you paste, and its bare spellings can reach your chosen transcription
provider.

**Refresh** gets new spellings. You can keep dictating offline. Local
rules win for the same phrase. Edits to the home copy stay in this
device’s webview storage until you choose **Save to Epicenter** or discard
them. If someone changed the home copy, review the two versions and
save again. After an uncertain save, refresh before trying again.

**Disconnect** removes the confirmed home copy. It leaves the local
dictionary and unsent draft intact. Reconnect to the same address to
resume. Clear the draft before disconnecting if you want it removed.

## Dictionary

In **Clean up**, enter one entry per line in **Dictionary on this device**.

```text
Epicenter
whisper ring -> Whispering
um ->
```

Only “Epicenter” goes to speech recognition as a suggested spelling.
Whispering replaces “whisper ring” with “Whispering” and removes “um”
on the device after optional cleanup. To suggest “Whispering” as well,
add it on its own line anywhere in the file.

This changes how existing dictionaries work. Arrow rules used to suggest
their right side to the models. Existing files stay untouched. Add the
spellings you want the recognizer to see. Cleanup receives the original
transcript and its instructions, with no dictionary attached.

## Connect a dictionary

In **Clean up**, enter your trusted Epicenter address under **Epicenter
dictionary** and choose **Connect**. Your Epicenter needs Whispering’s read
and save actions. Use HTTPS, or HTTP on loopback for a local server.
Only connect to a server you control. Its replacements can change what
you paste, and its bare spellings can reach your chosen transcription
provider.

**Refresh** gets new spellings. You can keep dictating offline. Local
rules win for the same phrase. Edits to the home copy stay in this
device’s webview storage until you choose **Save to Epicenter** or discard
them. If someone changed the home copy, review the two versions and
save again. After an uncertain save, refresh before trying again.

**Disconnect** removes the confirmed home copy. It leaves the local
dictionary and unsent draft intact. Reconnect to the same address to
resume. Clear the draft before disconnecting if you want it removed.

## What it stores

**History → Open folder** opens Whispering’s local data directory.
For a release build, look here on each system.

| System | Folder |
| --- | --- |
| macOS | `~/Library/Application Support/so.epicenter.whispering/` |
| Windows | `%LOCALAPPDATA%\so.epicenter.whispering\` |
| Linux | `$XDG_DATA_HOME/so.epicenter.whispering/` (usually `~/.local/share/so.epicenter.whispering/`) |

In `recordings/`, look for a matching pair such as `<id>.md` and
`<id>.webm`. Copy the Markdown file elsewhere to keep the
words after deleting a recording. Copy both files to keep the audio too.
By default, recordings stay until you delete them.
Choosing a time limit in **Settings → Storage** deletes older recordings
when you set the limit and each time Whispering starts.

```txt
settings.json           one key per setting: what transcribes, the microphone, shortcuts, output, cleanup
whispering.log          what went wrong that no screen says, one line each
dictionary.txt          words to spell as written, and `heard -> written` fixes
cleanup.md              your own cleanup instruction; without it, the built-in one
recordings/<id>.md      the note: the transcribed text as the body; front matter
                        says what became of the recording
recordings/<id>.webm    the recording's audio
working/                audio that is not finished yet: <id>.recording.webm while
                        the microphone records it, then <id>.webm while the worker
                        has it; a note is never here
```

A recording's id starts with the time it began, so a list of files sorts by
time and a recording whose note never got written still has a time. A
recording is listed from the moment it is handed over: as transcribing while its
audio is in `working/`, and as its note says once the audio is in
`recordings/`. You can edit the Markdown body in a text editor. Wait until
transcription finishes, since a successful retry replaces the body and
the words saved before cleanup.
Audio a session was still recording when it ended is moved into
`recordings/` at the next launch, untranscribed.

A note's front matter is one JSON value per line, and its body is the
transcribed text and nothing else:

```md
---
status: "copied"
durationMs: 4200
original: "remind me to send the invoice b4 friday"
problem: "NotPasted"
reason: "macOS has not allowed pasting"
---
Remind me to send the invoice before Friday.
```

| `status` | The text | `problem`, when there is one |
| --- | --- | --- |
| `transcribed` | made for a command, without copying | `NotCleaned`, or the microphone's |
| `pasted` | was pasted where you were typing | `NotCleaned`, or the microphone's |
| `copied` | reached the clipboard | `NotPasted`, `NotCleaned`, or the microphone's |
| `kept` | no new text was made | always one: `NoSpeech`, `NoTranscriber`, or the microphone's |
| `failed` | did not reach you | always one: `NotTranscribed`, `NoKey`, `NoModel`, `NotCopied` |

The microphone's problems say it ended the recording on its own:
`MicrophoneDisconnected`, `MicrophoneAccessOff`, `MicrophoneStopped` and
`DiskFull`.

`durationMs` is how long the audio plays. `original` holds the words
the transcriber returned when cleanup or dictionary rules changed them.
A retry that produces no new text keeps both the body and `original`.
`problem` names the first thing that went wrong. `reason` holds the
server or system message, when available. A note from before there was a `status` has none
and reads as `copied`, as does one an older Whispering left `transcribing`
or `cleaning`. A line you add to the front matter under any other
key stays there.

`settings.json` is one flat object. A fresh install has no file and reads
every key at its default; the keys, their types and their defaults are the
`Settings` struct in [`settings.rs`](src-tauri/src/settings.rs). A save
writes the keys in alphabetical order, and a key you add that Whispering
does not know stays in the file.

A model's file is not here either: it is in the Hugging Face cache
(`~/.cache/huggingface/hub`), which other apps on the computer share.

Whispering keeps server API keys in the system credential store
(Keychain on macOS).

## History

Search your transcripts in **History**. Open a recording to play it,
transcribe it again or copy its words. In the **…** menu, choose
**Show in Finder** on Mac or **Show in folder** on Windows and Linux.
This selects the Markdown transcript, or the audio if there are no words.
You can also find this command in the palette while the recording is open.

Select a passage in the transcript
or **Before cleanup** to copy just that part. In the command palette
(⌘K or Ctrl+K), **Copy latest** always checks the newest recording,
even when an older transcript is open. If the newest recording is still
being transcribed, the command tells you it is still in progress.

### Finding text saved in earlier builds

Choose **History → Open folder**, then open `Kept/data/dictations/`.
Each saved passage is a Markdown file you can open with a text editor.
Back up the whole `Kept/` folder, including its hidden `.epicenter/`
directory with connection details and delivery receipts.

Whispering leaves those files in place. It no longer sends copies or
retries deliveries. If you were waiting for a delivery, check the
destination directly. Any copies already delivered stay there.

## Code layout

Each layer imports only from the layers below it.

```txt
src/
  app.css                    the shared Epicenter styles, then Whispering's own colors
  routes/                    screens: read through queries, write through mutations
    +layout.svelte           the shared stylesheet and the Tauri startup check
    Pill.svelte              the pill as it is drawn, from plain data
    ToneIcon.svelte          the mark for how a result reads, on the pill and in the main window
    pill/                    the pill's own window; shows what Rust says, and presses the microphone
    (app)/                   the main window (a route group: no part of any address)
      +layout.svelte         the sidebar frame; sets the real DictationView, with what Rust says dictation needs
      +page.svelte           Home: the recorder or the first run, what dictation needs, the latest recording
      cleanup/               Clean up: on or off, the instruction with its switches, the dictionary, the chat model; and TextFileEditor, the one editor for both files
      CommandPalette.svelte  searches grouped actions and pages with ⌘K or Ctrl+K
      navigation.ts          names and routes shared by the sidebar and the palette
      States.svelte          development only: every state dictation can show, at `/?states`
      recordings/            History and the recording reader (`HistoryDetail`)
      Page.svelte            a page that scrolls as one column, under its name
      PageHeader.svelte      a page's name and the line under it
      settings/              Settings: one page (`+page.svelte`) with its list of sections, and one file per section, built of SettingsSection and SettingsRow
  lib/
    actions.ts               recording commands and the words each Copy action targets
    selection.ts             clips a selection to the transcript and original paragraphs
    dictation-view.ts        what a screen may know about dictation (`DictationView`)
    dictation.svelte.ts      the microphone as Rust last said it, for both windows, and what the pill says once a recording stops
    result.ts                pure rules: the words for what became of a recording (`Recording`), or of a press that made none (`NotRecorded`)
    needs.ts                 pure rules: the words and the fix link for each thing dictation still needs (`Need`)
    settings-sections.ts     the sections of Settings and the address of each (`/settings#microphone`)
    result-samples.ts        one of every status, problem and failure, keyed by the types, for the states page
    bindings.gen.ts          generated from `main.rs`: every command, and the types and constants Rust shares; the page's one way to call Rust
    queries.ts               the cache: TanStack Query over the commands, models, and microphones
    model-downloads.svelte.ts  how far each model download is, for any screen
    recorder.ts              the recorder plugin's microphone meter
    local.ts                 the transcription plugin's models
    shortcut.ts              pure rules: a shortcut's keys from a key press, and as a person reads them
    languages.ts             the languages a person can say they dictate in
    loudness.ts              a microphone's level as how loud it sounds, for every meter
    feed.ts                  pure rules: day headings, search matches, and how much was dictated
    cleanup-instruction.ts   pure rules: the sentence each cleanup switch and style owns, and how a click adds or removes that one line
    transcription-server.ts  the server's address and model, and presets
packages/                    what the app builds from, each with its own README
  recorder/                  the native recorder's TypeScript commands and types
  tauri-plugin-epicenter-recorder/  the recorder: it writes a recording's audio for the host, and meters for a page
  transcription/             transcribe.cpp, and the models it runs
src-tauri/src/
  cli.rs                     the program from a terminal: sends a call to the open app and prints its answer
  outside.rs                 the socket file the command calls through, and the answer to each call
  files.rs                   the folder: dictionary.txt and cleanup.md read, saved and deleted whole; sizes the recordings, opens the folder
  recordings.rs              a note's front matter (`Recording`), and how a note is read, written, listed and deleted
  microphone.rs              the microphone: its one state, what each press does, and handing a stopped recording to the worker
  worker.rs                  finishes recordings in working/ one at a time: transcribe, clean up, deliver, write the note in recordings/, move the audio beside it
  sounds.rs                  the notes that mark a recording starting and stopping, played through the default output
  keys.rs                    the Keychain
  logs.rs                    where log lines go: stderr, and whispering.log
  settings.rs                settings.json: every key, type and default (`Settings`), and its one reader and writer
  dictionary.rs              pure rules: what dictionary.txt says, its hints, and how its replacements apply
  cleanup.rs                 cleanup for the worker: when it runs, what the model is told, when its answer is thrown away
  servers.rs                 transcription and cleanup requests, with the key
  local.rs                   runs local transcription and sends live words to the pill
  pill.rs                    the pill's window: a panel over every app that never takes focus
  needs.rs                   what dictation still needs now, from the settings and the system; shows the window at a hidden start with something missing
  shortcuts.rs               works out which global keys to hold, holds them, and sends each press to the microphone
  paste.rs                   presses the paste keys, when macOS allows it
  autostart.rs               asks the system to open Whispering at login
  media.rs, media/           pauses and resumes the system's media, per platform
  main.rs                    the one list of commands, plugins, and what closing the window does
```

The layers answer different questions:

| Layer | Answers |
| --- | --- |
| `bindings.gen.ts` | What can the page ask of Rust, and what is it answered? |
| `queries.ts` | What does the screen show now, and when does it refresh? |
| `dictation-view.ts` | What may a screen know about dictation? |
| `dictation.svelte.ts` | What did Rust last say the microphone is, and what does the pill say once a recording stops? |
| `microphone.rs` | Is the microphone recording, and what does this press do? |
| `worker.rs` | What happens to a recording once it stops? |
| `outside.rs` | What does a call from a terminal ask, and what is it answered? |

## Check the desktop interface

From `apps/whispering`, run `bun run build` and then
`bun --install=force checks/history-copy.mjs`. The check uses Chromium,
sample recordings and a simulated native bridge. Set `CHROME_EXECUTABLE`
to your browser executable if Playwright has no Chromium installed.

## Releases

Run `bun install --frozen-lockfile` from the repository root. In
`apps/whispering`, run `bun run package` on each target at the same commit.
It builds the packages the UI imports, then prepares an unsigned installer
and a file recording its commit and SHA-256 in `installers/`. Use Apple
silicon with Xcode, Linux x64 with the Tauri libraries and Vulkan headers,
or Windows x64 with the Vulkan SDK, SPIRV-Headers on CMake's search path
and 7-Zip (`7z`) on PATH.
The [workflow](../../.github/workflows/release.whispering.yml) lists the runner prerequisites.

Collect the three installers, the Mac app archive and their JSON files in one
`installers/` folder.
Run `bun run release` from that checkout. It verifies the files and writes
`SHA256SUMS` without contacting GitHub. Dispatching the workflow with its
defaults does the same rehearsal.

For a signed candidate use a clean main checkout and `bun run package --signed`.
The Mac needs the Developer ID certificate, its password, signing identity,
Apple ID, app password and team ID. Run `bun run sign` with the Tauri signing
key and password on each host. Collect the signatures alongside the installers.
Install Minisign on the machine assembling the draft. `bun run release --draft`
checks the signature, filename and signed version of every file against the
public key in the app. It targets the checked commit and refuses an existing tag.
Choosing `draft` on the workflow runs those steps. Windows Authenticode
publisher identity requires separate signing.

Before publishing manually, install on clean machines, record, transcribe
locally and paste. Update the download page with the exact tag and platforms.
Leave GitHub's Latest setting off. Whispering 7.11 checks
`releases/latest/download/latest.json`, and 8 has a new app identifier.
Keep `latest.json` off the GitHub release.

After publication, run `bun run feed` at that release commit with Minisign
installed. It downloads the public update files and signatures, verifies them
again and writes the website manifest. Review and merge that change to offer
the update in Settings → General. To withdraw it, revert the website change.
Clients already upgraded need a higher version containing the fix.

## Decisions

**Compose dictionaries when reading them.** The worker reads local
`dictionary.txt` and the last confirmed `home-dictionary.json` for
preview and transcription. Append local lines after shared ones.
The last rule for the same phrase wins, even within one file. Bare
spellings stay independent of all replacements.
At each position the longest whole phrase wins. Read left to right
once so a correction cannot trigger another correction. Preserve formatting.
A deletion consumes an immediate comma and one following space or tab,
or one preceding separator before punctuation or a line ending. Writing a merged dictionary back
would make a removed home spelling look like a permanent local entry.
The editor stores drafts by HTTPS origin (loopback also accepts HTTP).
The origin identifies the home, so review it before reusing an address.
Requests never follow redirects. Refresh is explicit. An ordinary query
invalidation reads the disk copy. A save sends only the home draft and
its starting revision. Refresh preserves the draft and its original text
for comparison. Never publish or retry on reconnect.

**Verify local transcription libraries inside each Windows and Debian installer.**
The CPU and Vulkan backends load at runtime, so a build can succeed with
either missing. Packaging requires both in staging, then extracts the
installer and compares every staged library byte for byte in its installed
location. The Mac links the engine statically.

**Whispering checks for updates only on request.** The app checks
`https://epicenter.so/whispering/latest.json` and asks before installing.
It rechecks the chosen version, requires the publisher’s signature to cover
that version and checks for unfinished recordings after the download.
Windows and Debian use their installers directly. A Mac needs the stapled
app in a tarball for updates and the disk image for manual installs.

**Cargo owns the program version.** Change `src-tauri/Cargo.toml` and refresh
the workspace lockfile. Tauri reads it directly. Packaging derives filenames
and the `whispering-vX.Y.Z` draft tag from it. A release can take hours,
so the draft targets the checked commit even when main advances. Maintaining
a second version in the private frontend or asking for a tag first adds
another opportunity to release the wrong build.

- **Preparation must finish SvelteKit sync successfully.** A broken Vite config
  must fail preparation so it is fixed before development or a build continues.
  Refused: swallowing sync failures with `|| echo ''`, which reports success
  while leaving generated types missing or stale.

### Storage

- **Leave any existing `Kept/` directory alone.** Passages saved in an
  earlier build may contain edits or be the only surviving copy of a
  transcript. Importing them into History would subject them to recording
  retention. A fresh install creates no collection.
- **A recording is a note and its audio, joined by id, with its time in the
  id.** The audio is made with the recording and deleted with it. Refused: a
  `recordedAt` field in the note, which a crash before the note is written
  would lose.
- **The folder is the state: where a recording's audio is says what is
  happening to it, and a rename is each hand-over.** A recording is
  `working/<id>.recording.webm` while the microphone writes it. Stopping
  sends the recording's job to the worker, renames the audio
  `working/<id>.webm`, which hands it over, and nudges the worker. The
  worker takes the oldest `<id>.webm` in `working/` (a recording name is
  no id, so it never takes one still recording), finishes it, writes the
  note `recordings/<id>.md` with how it ended, and moves the audio in
  beside it. Transcribing again moves only the audio back (`worker.rs`).
  A note never leaves `recordings/`, so the worker has a recording exactly
  while its audio is `working/<id>.webm`: the list shows it transcribing
  then, a delete of it is refused, saying why, and a sweep
  passes it over. No lock spans the folder, no list of busy ids is kept, and
  nothing written at stop has to be marked or repaired later. The rule
  this rests on: a rare failure is accepted when it is visible and
  recoverable, because it shows in the list and Retry, Delete or the next
  launch fixes it;
  a guard stays only where a failure would lose audio, paste the wrong
  text or into the wrong place, send audio somewhere the person did not
  choose, or fail silently. So a crash between the note and the audio's
  move leaves the note written and the audio in `working/`: the row says
  transcribing, with its text, and the next launch finishes it again,
  copied. Refused: one lock over `recordings/` with the ids
  queued or in progress and the recording under way held in memory beside
  it, which every write, edit, delete and sweep had to take, and which
  made deleting cancel, edits wait and the windows hear steps in the order
  the lock let them; a note written `transcribing` at stop, which a launch
  then had to find and mark `Interrupted`; and the note moving with the
  audio, which let a crash split the two across the folders and gave the
  list, a retry and a delete each a rule for it.
- **Rust is the one writer of `recordings/` and `working/`.** The microphone
  writes and renames in `working/`, the worker files recordings away, and
  the window lists and deletes recordings and sweeps away old ones
  only through Rust's commands (`recordings_list`, `recording_delete`, `recordings_delete_older`, and
  `recordings_count_older` to ask how many would go).
- **Rust is the only reader and writer of a note, and its type is the only
  definition of one.** `recordings.rs` defines the front matter as the
  `Recording` type. `recordings_list` returns display-ready rows in one
  call. Each has `{ id, at, note, text, audio }`. Rust reads `at` from the
  id as milliseconds since 1970, or returns null for an id without a time.
  A row's status is its note's, with one exception the folder itself
  says: a recording whose audio is in `working/` is listed as
  `transcribing`, with the text its note had, if it has one. So a new
  recording is listed from the moment it is handed over, and a retry's row
  and its open box stay while the worker has it; `audio` is false
  meanwhile, since there is none in `recordings/` to play. TypeScript reads the
  generated type, adding only that a field a status omits reads as
  undefined (`Recording` in `result.ts`), so a screen reads `original`
  without asking the status first. Refused: parsing notes or decoding
  timestamps in the page; a status the worker lays over a row from memory;
  and leaving a retry out of the list, which made its row vanish and an
  open box go blank until it was done.
- **A write keeps every front matter line that is not a recording's own.**
  The five keys of a `Recording` are rewritten; any other line in the note
  is written back as it was, after them. Refused: writing only what the
  type knows, which drops a tag someone added by hand.
- **A note's front matter is one union on `status`, of outcomes only.**
  `pasted` and `copied` say where the text went. `transcribed` means text
  was made for a command, even if its caller left. `kept` means the latest
  attempt produced no new text. `failed` identifies a broken step.
  Both can still carry text from a previous attempt. What a recording
  is doing while the worker has it, `transcribing` or `cleaning`
  (`Progress` in `worker.rs`), is said to the windows and never written. The tone a screen shows comes from the status and whether there
  is a problem: failed is bad, kept or a problem is worth reading, and
  text that went out with no problem is good. Refused: separate fields for
  each thing that can go wrong, which allowed combinations no recording
  has; and progress in the note, which a crash left saying a recording was
  under way when nothing had it.
- **A recording carries at most one problem, the first that happened.**
  The microphone ending the recording comes first, then cleanup, then the
  paste. So a recording the microphone ended says that, whatever came
  after: one with no speech in it is `kept` with the microphone's problem
  and not `NoSpeech`. `reason` has one meaning, the cause's own message,
  and a problem with no message has no reason. Refused: a list of
  problems, which every screen would have to rank again; and one
  `MicrophoneEnded` problem with the recorder's code as its reason, which
  gave `reason` a second meaning.
- **Every status draws its problem from one list (`Problem` in
  `recordings.rs`).** Which problems a status carries is what the worker
  writes, and nothing checks it: a note written by hand as `pasted` with
  `NotPasted` reads as that, and `showResult` has words for every pair, a
  status's name and what its problem adds to it. Refused: a list per
  status (`PastedProblem`, `CopiedProblem`, `KeptProblem`,
  `FailedProblem`), which named the microphone's four endings three
  times, converted them three times, and made the page key its words by
  status and problem to follow them.
- **Only what is written is in the format, and the views hold no
  recording's state.** Text always goes out, even when its note cannot be
  written: the words matter more than the note. The failed write is logged,
  and the audio is moved into `recordings/` with whatever note it had, or
  none. Refused: the
  `TextNotSaved` and `CleanedNotSaved` results the page once held in memory
  to say so, which no note could say and which needed a second copy of
  every recording's result in the page.
- **A note with no `status` reads as `copied`, and no note fails to read.**
  A note written before there was a status always had its text on the
  clipboard, and whether it was pasted is not known. Front matter that is
  no `Recording` (an unknown status or problem, a field of the wrong type)
  reads the same way: `copied`, with the length
  and `original` it states, or a length of 0, which no screen shows. So
  does a note an older Whispering left `transcribing` or `cleaning`, or
  marked `kept` with `Interrupted`.
  Nothing on disk is rewritten to bring it up to date. A file in
  `recordings/` whose name is no recording's id is not listed.
- **What a session that ended was recording is kept and listed at the
  next launch. Work already handed over is finished and never
  pasted.** Nothing can be recording at launch, so before the microphone
  exists (`worker::start`, so a move never takes a recording under way)
  every `working/<id>.recording.webm` moves to `recordings/<id>.webm`. It
  may be a recording under way at a quit or a crash, which the recorder
  finished or left whole to its last second, or one the person cancelled
  whose delete failed, or a hand-over whose rename failed; nothing says
  which, so none is sent anywhere unasked. It is listed as audio with no
  note, and Transcribe or Delete settles it. Everything handed over
  (`working/<id>.webm`) the worker then finishes with nothing riding: with
  the settings read then. Recovery copies ordinary transcripts. A
  `-cli` suffix on an ID marks a command recording so recovery keeps
  the text in History without copying it. Refused: handing what was being recorded over
  at launch, which transcribed and copied audio the person had cancelled;
  and marking it `Interrupted`, which needed a note written at stop and a
  pass over every note at launch.
- **Transcribing a saved recording again is a first try that never
  pastes.** Its audio moves back to `working/`, and it
  takes its turn through the same steps as a new recording, with the
  settings read when Transcribe was pressed riding with it
  (`Worker::again`). Two things differ. The new text is copied and never pasted: the person may be in
  another app by then. And the note has text already: a retry that cannot
  transcribe keeps both the body and the original words, even when the
  person cleared the body. A new transcript replaces both together, even
  if the clipboard refuses the new text. Either way
  the note's status becomes what the try came to, `failed` with its
  `problem` and `reason` when a step failed, so the failure is on the
  recording whether or not it is still the newest. While the worker has
  it, the recording is listed as transcribing, and cannot be deleted. Quitting during a retry leaves the audio in `working/`, and the
  next launch finishes it. A refused try (no audio) is the command's
  error, which History toasts: a person clicked there. A second
  press finds the audio in `working/` already, and changes nothing. Refused: a note that says `transcribing` meanwhile,
  which a quit left behind; and keeping the old status when a try fails
  and saying the failure on the pill alone, which said nothing at all once
  a newer recording was the latest; and reading the settings when the
  worker takes it, as for what a session left, which could send a retry
  that waited its turn to a server chosen after the click.
- **Settings that cannot be read transcribe nothing.** A recording started
  while `settings.json` is unreadable is still recorded, from the default
  microphone, and is marked `failed`, with the
  file's error as the reason.
  Refused: transcribing with the defaults, which sends audio somewhere the
  person never chose.
- **Rust is the only reader and writer of `settings.json`, and its
  `Settings` struct is the only definition of the file.** `settings.rs`
  holds every key, its type and its default. The page's `Settings` type
  and the defaults are generated from the struct
  (`bindings.gen.ts`, checked fresh by `cargo test`), and the
  page reads through one command, `settings_read`, into the query cache.
  Refused: a schema on each side, which are two definitions of one file;
  and a Svelte copy of the settings kept beside the query cache.
- **`settings.json` changes through `settings_update`, one Rust command
  that reads the file, merges the change, and writes; the last write
  wins.** The bytes go to a temporary file of the write's own, are
  flushed to the disk, and are renamed over the old file, as a note's
  are (`files::replace`), so the file is always one write whole. Nothing
  makes updates take turns, in Rust or in the page: two in the same
  instant both read the file before either writes, and one change is
  lost. That setting flips back on screen, since every write reads the
  settings again, and setting it again keeps it. Outside the
  window, settings change by editing the file: the settings queries are
  always stale (`queries.ts`), so the file is read again for each
  recording, when a screen opens and when the window comes back, and an
  edit applies with no restart. A change that
  names no setting, or a value its setting cannot hold, is refused whole
  and says which. Refused: a lock around each update in Rust and a
  mutation scope in the page, which made two writes a person cannot
  make in the same instant wait on each other; and one temporary name
  for every write, which two writes at once would both write into,
  renaming a mix of the two over the file.
- **A write never drops what `settings.json` holds.** A key this version
  does not know stays in the file, as a note keeps its extra lines. So
  does a known key's value this version cannot hold, such as a provider a
  later version adds or `"30"` typed by hand: it reads as the default and
  is written back as it was. Only an update that changes that key replaces
  it. Refused: writing the default over it, which loses a newer version's
  setting the first time an older one saves anything.
- **`settings.json` is one flat object, and every key has a default.** A
  key reads `group.name`, as in `transcription.server.baseUrl`. A missing
  file or a mistyped value reads as the default, so no screen handles a
  missing key, and one bad value costs one setting: Rust checks each key on
  its own (`fits` in `settings.rs`), since reading the whole file into the
  struct at once would turn one bad value into every default. A file that
  is there and is not a JSON object (not JSON at all, or `null`, a list or
  a string) is an error: it is never read as empty and never written over.
  Both transcription providers stay in the file while
  `transcription.provider` names the one in use; code asks `transcriber()`,
  which is Rust's too, and gets exactly one of the two. Refused: nested
  groups with optional fields, where changing one value meant rewriting
  its group and "not set up" was a missing key; and a union in the file,
  which would forget the server's address on a switch to the on-device
  model, though cleanup still needs it.
- **Recordings are kept forever unless a number of days is chosen, and
  old ones are deleted at launch and when the number is chosen.**
  `recordings.keepDays` is null or a count of days; an older recording is
  deleted, note and audio, by the worker when the app opens, with the
  settings read then (audio the last session was recording, moved into
  `recordings/` just before, included), and by Storage when a number is chosen
  (`recordings_delete_older`). Choosing fewer days asks first and says
  how many recordings go: Rust counts them (`recordings_count_older`) by
  the rule that deletes them, so what is old is decided in one place. A
  recording that grows old while the app runs stays until the next
  launch, which loses nothing. A recording whose audio is in `working/` is
  passed over, so nothing the worker has is ever deleted. Only file names
  are read. A recording's age
  is read from its id. Refused: a sweep after each recording the worker
  finishes, a second time to read the settings for a deletion nobody
  waits for; and a limit by count ("the last 100") beside the limit by
  days, a second mode for the same wish.
- **The desktop API key lives in the Keychain and only Rust reads it.** The
  page sends a request and never holds the key. Refused: `localStorage` on
  the desktop, which is a plain file on disk and puts the key in the page.

### Engine and desktop

- **The root layout checks `isTauri` before mounting either window.**
  The plugin calls that need channels live in `src/lib/recorder.ts` and
  `src/lib/local.ts`.
- **The page calls Rust only through the generated commands.** `commands`
  in `bindings.gen.ts` is generated from the one list in
  `main.rs`, so a call's name, its arguments, its answer and its error are
  Rust's own, and a command renamed in Rust stops the page compiling. A
  screen reads and writes through `queries.ts`, where `said` turns a
  command's error, a sentence Rust wrote and shown as it is, into the
  `message` a screen reads; a call no screen watches (a press) uses
  `commands` as it is. Refused: a module per group of commands that typed
  `invoke('name')` by hand and copied Rust's types beside it, a second
  definition that still compiled when it was wrong.
- **The desktop app transcribes on this computer unless a server is
  chosen.** A fresh install needs one model download and no account, key or
  network after it. The engine is transcribe.cpp, in the transcription
  plugin, which also lists, downloads and removes models. Parakeet TDT,
  both Unified models and Whisper accept dictionary terms through the runtime's vocabulary
  option. A hint can improve spelling without guaranteeing it. Refused: a server as
  the only way, which left a new install doing nothing until an address
  and a key were typed in.
- **Start with Parakeet Unified for English.** It shows words while the
  person speaks and finishes short recordings about as quickly as TDT.
  TDT is smaller and multilingual but has no live preview. When the file
  names a non-English language without a model, start with TDT. A saved
  model always wins, even if the person later changes a server's language.
- **The first on-device recording after installing or updating Whispering
  lands seconds late on macOS.** macOS compiles the Metal shaders that
  transcribe.cpp ships as source. Later recordings are fast because macOS
  caches the compiled shaders, even across launches. The fix belongs in
  transcribe.cpp, which can ship precompiled shaders. Refused: warming up
  the GPU at launch. It adds a command and a trigger and spends CPU time
  compiling shaders for people who never transcribe on this computer.
- **The CLI takes live speech only.** The worker reads each
  recording from `working/<id>.webm`, including retries and crash recovery.
  Accepting paths from other programs let long file jobs delay dictation
  and applied personal settings to unrelated audio. Programs with their
  own audio choose their own transcriber.
- **Rust answers the `whispering` command through a private socket.** The
  [socket protocol](src-tauri/src/outside.rs) describes access, startup,
  framing, limits and errors. The socket lives in the app's data directory
  because macOS can clear idle files from its temporary folder while the
  app is running. If binding fails, Whispering logs it and keeps running.
  The same microphone answers the command and the windows, so
  calls work while the main window is closed or loading.
  Refused: relaying calls through the page, which dropped them on reload;
  HTTP on localhost, which websites can reach; and an MCP server, since
  an agent can use the command with its shell's approval for microphone
  access. The socket uses the same five verbs as the CLI and lists them
  when an action is unknown. Quitting turns the command off. A caller
  leaving lets an ordinary microphone press finish.
  Copy stays in the palette because other callers can read the note.
  Settings stay editable as a file.
- **`dictate` can receive only a recording it started.** The microphone
  accepts the request only when idle. The reply travels with the job.
  Reading the latest note could return another recording. A caller must
  keep both sides of the socket open. Disconnecting before stop cancels
  that caller's microphone. A failed folder scan releases the waiting
  caller with an error and leaves the audio recoverable. The caller
  chooses what runs next. Whispering needs no command runner or executable settings.
- **Recording commands never start Whispering.** The CLI connects once
  and exits 2 if the socket is missing or refuses the connection. A hidden
  start from the terminal could make macOS attribute microphone and paste
  permissions to the terminal.
- **Rust holds the microphone, in one state kept in memory only: idle,
  opening, listening or closing.** `microphone.rs` is the one place it
  changes. One task owns the state and takes one input at a time from one
  channel. It handles shortcut, window and CLI requests, the recorder's
  level and endings, and the answers of its own slow steps. Opening (the
  system's permission prompt, the device) and closing (finishing the
  file, handing it over, deleting a cancelled recording's audio) run off
  that task, so the task never waits. While opening or closing, the pill
  shows progress and the CLI reports a busy microphone. Start never stops
  a recording and stop never starts one: the pill's Stop is a stop, so a
  click that lands just after a recording ended does nothing. Every change
  is the event `microphone`, to every window, the pill's too, and
  `microphone_read` answers the state to a window that just loaded; the
  windows hold no copy, so reloading the page while the microphone listens
  loses nothing. Nothing of the state is on disk: after a crash the
  microphone is idle, and what was captured is listed at the next launch,
  to transcribe.
  Refused: queueing presses, which needed a separate queue alongside the
  microphone state; a lock around the state, which a slow open would hold
  against every press; the state in the page, which a reload lost and
  which every other caller had to go through; and rules for a press while
  it opens or closes (a stop that gave up on an opening, a start refused
  while closing, a caller answered what that opening or closing came to,
  a press that waited for an earlier slow device), which cost a list of
  waiting callers, a record of the unanswered device and a test each, for
  a press the pill already showed was early.
- **A press answers one shape, `{recording, id}`.** Once the microphone is
  listening or idle, a window's `microphone_press` or one of the command's
  four presses answers whether it records now and the id of the recording it
  started, or stopped and handed to the worker; the id is null when
  nothing was kept. A toggle that starts a recording says its id then, not
  only when it stops. While opening or closing, the window ignores a
  press and the CLI returns `NotStarted`. A script cannot see the overlay
  and could otherwise mistake an ignored stop for an idle microphone.
  Refused: an answer per verb (`Toggled`,
  `Cancelled`), two shapes for one question; and the microphone's whole
  state as the answer, which has no id to give once it is idle.
- **What the last press came to rides on the two events there already
  were, and Rust keeps nothing to say it with.** The pill shows, in this
  order: a recording under way; a press that left no recording handed over
  (a microphone that would not open, a rename that failed), which is why
  the microphone is idle; and the newest recording's last step. Each rule
  has one place:
  - *A press that left no recording handed over* rides on the microphone's return to idle
    (`Microphone::Idle { failure }` in `microphone.rs`), the event that
    press already ends in, so the windows hear it as it happens. The state
    holds it until the next press opens the microphone, which is how a new
    press clears it, in every window at once. The main window shows it as its banner. A window's first read of
    the microphone drops it, so one that loads later says no old failure,
    and dismissing it is that window's own.
  - *A step of a recording or a retry* rides on `recordings-changed`: the
    event carries the recording's id and what it is doing (`transcribing`,
    `cleaning`, never written) or how it ended, the note the worker files
    (`note`); any other change sends the event with nothing (null).
    `transcribing` is said at the hand-over, once the rename has
    succeeded and before the worker is nudged, so it comes before the
    microphone says idle and the pill goes from Saving to Transcribing
    with nothing to wait for, and before anything the worker says of that
    recording; a rename that fails says nothing is under way. A retry says
    it once its audio has moved, so the list read then shows it
    transcribing, and a recording a session left has it said as the worker
    takes it. After that one worker task says each step, so they arrive in
    order. Every other change (a delete, a sweep) is no step. The
    pill reads no file and no list.
  - *The pill's whole rule* (`watchPill` in `dictation.svelte.ts`): take a
    step when its recording is the one showing or a later one, since an id
    starts with its time. So an earlier recording that finishes later says
    nothing over a newer one, and nothing shows when the window loads,
    because no event has come. A recording deleted while its result shows
    keeps showing until its moment passes, which is harmless.
  - *A new press clears a finished result* as the microphone opens, and
    not a recording still being worked on, which shows again if the press
    comes to nothing.
  - *How long a result stays* is the pill's own, by its tone (below).

  The pill holds two things: the step showing, and which result has had
  its moment. Given up: a recording transcribed again shows on the pill
  only when no later one has shown there since the window loaded; and a
  window that reloads during a recording shows it from its next step.
  Refused: an `outcome` event that Rust said once and kept nowhere, which
  needed the folder to hold the latest recording's id and what was last
  said of it under a second lock, a rule for which recording was the
  latest, and a null to clear it; the pill reading the list at each
  change to find the newest note, which needed a baseline read, a queue
  of reads and a count of them, and lost a recording whose first step was
  read by an earlier recording's event; a file or a third event for the
  failure with no note; a `gone` flag on each change so the pill could
  drop a deleted recording's result a few seconds early; the main window working out the newest from the
  list and sending it to the pill, which left the pill blank while that
  window reloaded; and a command that reads the last result, which would
  say it again on every reload.
- **A device that has not opened in ten seconds is given up on, and
  nothing waits for it.** Media is paused before the system's permission
  prompt and the device, either of which may never answer. A device that
  has not opened ten seconds after access was allowed (`OPENING` in
  `microphone.rs`: a Bluetooth microphone that never connects, a driver
  that hangs) ends the opening as a failure: "The microphone did not
  start. Try again." The music plays again and the microphone is idle.
  The limit starts once access is allowed: the first run's prompt sits in
  the opening too, and a person reading it takes as long as they take.
  Each step's answer carries its recording's id, so whatever the device
  says after its opening ended is not the next recording's: one that
  opened late is closed and its audio deleted, and an error is dropped,
  unsaid. While that device still has not answered, the recorder refuses
  the next press at once in its own words ("The microphone is still not
  answering"), which may be until Whispering restarts, since the system
  gives no way to stop an open under way; the press fails visibly and the
  person tries again. Refused: cancelling an opening, which needed a late
  answer to be told from the next press's and a press made right after to
  wait for the slow device; a separate path and wording for a press
  during a stuck device; and timing the prompt as well, which fails a
  press for reading.
- **Quitting while recording keeps the audio.** On exit the recorder
  finishes the file, which the next launch lists, untranscribed, for
  Transcribe or Delete. Music the recording paused stays paused, which
  shows and a press of play fixes. Refused: resuming it on exit with half
  a second's wait, an input and a wait in the quit for something the
  person sees and fixes at once.
- **The chosen microphone is a preference.** `microphone` in
  `settings.json` is the id of the one to prefer. A recording is made from
  it when it is connected and from the system default when it is not, and
  the setting is never cleared, so AirPods left in their case cost
  nothing and are used again once they are back. The recorder decides
  this in one place as it opens a device (`resolve_device`), for a
  recording and for the microphone test in Settings alike. The picker goes
  on showing the saved microphone as the choice, says it is not connected,
  and names the default in use. Only no microphone at all is a failure.
  The id is Core Audio's device UID (`coreaudio:<UID>`), which is meant
  to persist for a device across reconnections and restarts. A device
  whose UID does change reads as not connected until it is chosen again.
  The list of microphones is asked again when the window comes to the
  front, so the picker and a test under way follow a microphone connected while
  Whispering was behind another app.
  Refused: failing the press when the chosen microphone is missing
  (`InputUnavailable`, its own wording and a link to Settings), which
  made a person who pressed the key and talked lose the words to a
  setting they had forgotten; clearing the setting on a miss, which
  forgets the choice the first time it is unplugged; and storing the
  microphone's name to find it by, since two of one model share a name.
- **The settings are read once, when a recording starts, and ride with
  it.** That one reading chooses the microphone, whether media pauses and
  the sounds play, and everything the worker does with the recording
  after: the transcriber, cleanup and whether to paste. Changing a setting
  while recording changes the next recording. They ride as the
  recording's job, which the hand-over sends to the worker on its channel
  before the rename, and which the worker keeps, by id, until it takes the
  recording. Once the worker finds a file it reads its channel before it
  looks up the job, so the job sent before the rename is there. Transcribe
  sends one too, read at the click, with paste off. Only a recording a
  session that ended left in `working/` has none, and it is read with the
  settings then and copied, never pasted. Refused:
  reading the settings when the worker takes a recording, which would
  paste or clean up a recording made under other settings with no sign;
  and the jobs in a map under a lock beside the folder, which the
  worker's own task holds alone.
- **A stopped recording is always handed over.** The microphone renames
  it itself (`Worker::hand_over`) before the press answers; no note is
  written then. A file the recorder could not finish is handed over all
  the same, with a length of 0: the decoder reads the whole seconds that
  reached the disk. Why the microphone ended the recording rides with it,
  even when that landed while the microphone was closing: it is handed
  over after the recorder has stopped. Only a rename that fails leaves the
  press's failure, with that reason; the audio stays under its recording
  name, and the next launch lists it, to transcribe. Cancel deletes the
  audio and hands nothing over; a delete that fails is logged, and the
  next launch lists the audio for Delete, never transcribing it.
- **One worker finishes recordings one at a time, oldest first.** It lists
  `working/` and takes the oldest `<id>.webm`, and an id starts with its
  time, so a long sentence lands before the short one said after it with
  no ordering code. A nudge carries nothing: the folder is the queue, and
  the jobs on the channel only say how to finish what it holds. A
  recording whose audio cannot be moved into `recordings/` is not taken
  again that session (a set of ids the worker's task holds), so it is
  never transcribed over and over; it is listed as transcribing until the
  next launch finishes it, as it finishes anything a session left. A move
  that fails every time fails again at each launch, in sight. A server
  request gives up after two minutes, its own timeout
  (`servers::TIMEOUT`), so a server that never answers holds the
  recordings after it no longer than that. A model on this computer has no
  timeout: it cannot be stopped part way, and must never run beside the
  next recording. Refused: a channel of jobs as the queue, which held in
  memory what the folder already says; transcribing side by side with a
  thirty-second wait for the recording before, which needed turns, results
  and promises in the page; and delivering each recording as its
  transcript arrives, which left the clipboard holding whichever finished
  last.
- **One test follows a recording from the press to the paste through the
  real pieces.** In `outside.rs` it sends `toggle` twice over
  the socket, to the microphone (`Engine`), the worker (`worker::run`) and
  the folder as the app runs them, and reads the note and when Escape is
  held. Only the two `Hands` are stood in for:
  the hardware and the clock, and the network, clipboard and keyboard. It
  runs again for settings that cannot be read, and for a recording made
  while the one before is still transcribed. Refused: testing the
  microphone only up to the queue and the worker only from a hand-made
  job, which both pass while the handover between them is wrong.
- **The text always reaches the clipboard; paste at the cursor presses
  the paste keys as well.** The clipboard is never put back as it was, so
  a paste that cannot land costs one ⌘V. On a Mac the press needs the
  Accessibility permission, and Whispering asks macOS before each paste
  and says "Copied, not pasted" when the text is copied but the paste
  fails. The recording's result gives the reason and says when cleanup
  failed. Nothing is pasted while Whispering's own window is in front. The
  first time, "Allow in System Settings" has macOS ask and list Whispering
  under Accessibility, where it is otherwise not shown at all. Refused:
  borrowing the clipboard and restoring it after the paste, which needs a
  native copy of every clipboard format and a guess at when the other app
  has read it.
- **Media pause lasts for the recording and resumes only when something
  was playing.** Whispering uses the system's media controls. On a Mac it
  cannot ask which app is playing, so it resumes the system's current
  player when any app had sound going as the recording began. Known: a
  recording started within a moment of the last stop sound can count
  Whispering's own sound as playing, and resume a player the person had
  paused.
- **The start and stop sounds mark the start and end of a recording, and
  Rust plays them.** The microphone says when each is due and `sounds.rs`
  plays it: the start sound once the microphone is open, the stop sound
  once a kept recording's file is finished, and none for a cancelled
  recording or a microphone that would not open. Each note is a sine
  wave made in code, played through the system's default output on a
  thread of its own, which closes the output once it has taken the whole
  note and a moment of silence after it, however late it started (three
  seconds at most), so a slow output does not cut the note short. Leaving
  it open would count as sound playing, and media pause would resume music
  the person had paused. Media pauses before the microphone opens and
  before any sound of ours. An output that will not open plays nothing.
  Refused: the main window's page playing them through WebAudio when Rust
  said so, which needed an event for it, was silent while that page
  reloaded, and was held back by the web view's rule that a page a person
  has not clicked may not play sound.
- **Closing the window does not stop dictation on a Mac.** The window
  hides, the app stays in the Dock with its shortcuts working, and a click
  on the Dock icon brings the window back. Opened by the system at login,
  it starts hidden the same way, unless dictation still needs something:
  then the window is shown. Elsewhere, closing the window quits.
  Refused: letting the window be destroyed, which left the app running on
  the pill's hidden window with no page to hear a shortcut.
- **What Whispering can only log goes to stderr and to `whispering.log`
  in the app's data directory.** A socket that would not bind, a
  cancelled recording that could not be deleted, a note that could not be
  written: `logs.rs` writes each as one line with its time, level and
  module. Native `transcribe_cpp` messages can quote private dictionary
  terms, so the logger drops them before writing to either destination.
  The file is appended to, and a launch that finds it over a
  megabyte starts it afresh. Before this, every `log::` call went nowhere,
  since nothing was installed to take them. Refused: a logging plugin
  with rotation, formats and a console bridge, a dependency tree for some
  forty lines; and a toast for these, which are not what a person did.
- **Rust says what dictation still needs, worked out afresh each time and
  stored nowhere.** `needs.rs` lists what is missing now, from one fixed
  set (`Need`), in the order a press meets them: the shortcut is not held,
  with the system's reason; microphone access was refused; transcription
  on this computer has no model, the chosen one not downloaded or none
  chosen; a server has no address or names no model; Accessibility is off
  while paste is on. Each asking reads `settings.json` and asks the
  system, so the list cannot disagree with either. A shortcut that was not
  held is tried again as the list is read (`Shortcuts::unheld`), so keys
  another app has let go of are held, and gone from the list, the next
  time the window comes to the front; with nothing wrong, the system is
  asked nothing. One command answers it (`needs_list`). The page reads it through
  `queries.ts`, again after every write and when the window comes to the
  front, and words each need with its fix link in one table keyed by its
  name (`needs.ts`). Home says each, the sidebar and the settings sections
  carry a mark, and the Shortcuts and Output rows read their own need from
  the same list. Opened hidden at login with anything missing, Whispering
  shows its main window instead, once the shortcuts are held: out of
  sight, a shortcut another app holds would leave it deaf with no sign.
  Microphone access is a need only once it is refused. Rust reads the
  decision macOS holds without asking (`access_denied` in the recorder):
  denied or restricted is a refusal, and "not determined" is a person not
  yet asked, which is no need. So a fresh install is not shown a problem
  it does not have, nothing prompts at launch, and the first press asks.
  Elsewhere there is no decision to read, and a refusal is the press's
  failure. macOS asks only once, so the fix is the switch in System
  Settings: the need links to the Microphone section of Settings, whose first row
  says so and opens it there (`microphone_allow`), as the Output row does
  for Accessibility. A settings file that cannot be read names no setting's need,
  and the window says that itself.
  Refused: the page assembling the list from separate questions (the
  transcriber, the models, `paste_allowed`, `shortcuts_problems`), which
  knew nothing while the window was closed and left a refused shortcut on
  one settings row; a stored "set up" flag, which can disagree with the
  disk; asking for the microphone at launch to find out; and a need for
  a missing API key, since a server on this computer takes none, a
  recording that lacks one fails with a note that says so, and reading the
  Keychain each time the window comes to the front can make the system
  prompt.
- **Whether Whispering opens at login is the system's to remember.** The
  switch asks the system and changes it there; nothing in `settings.json`
  repeats it, so the two cannot disagree.
- **Escape cancels a recording, and is held only while the microphone
  listens.** Otherwise Whispering does not hold the key, so Escape is
  every other app's; while it opens or closes a cancel is ignored, so
  Escape is not held then either. The microphone says at each change of its
  state whether a cancel would throw something away, and that alone holds
  Escape and lets it go, so every way out of a recording (a stop, a
  cancel, a microphone that is unplugged) lets it go.
  Escape alone cannot be the shortcut that starts and stops, and its row
  says so. Refused: a cancel chord held all the time, one more shortcut to
  learn for something only ever wanted while recording; and a setting to
  turn Escape off (`shortcut.escapeCancels`, removed in version 8), a
  switch for a key that is only taken while there is a recording to
  cancel, which every reader of the shortcuts then had to ask about.
- **The language dictated in is one setting, sent to whatever takes it.**
  Settings shows the language picker for Whisper models and servers.
  Parakeet TDT and Nemotron Unified detect the language. Parakeet Unified
  accepts only English. All three hide the picker and leave `transcription.language`
  intact so switching back restores the previous choice.
- **One shortcut starts a recording and stops it, and a key coming up
  means nothing.** `settings.json` names its chord (`shortcut.toggle`).
  Rust holds it and sends each press straight to the microphone
  (`Engine::key`): a press starts, the next stops, and one while the
  microphone opens or closes is left alone. A new shortcut is refused when
  it would be lost to typing: a key that types needs Control or Command,
  and Shift alone is never enough. A chord another app holds leaves the
  shortcut off and is one of the things dictation needs, said on Home and
  on its settings row. Refused: hold to talk
  (`shortcut.hold`, removed in version 8), a second chord that recorded
  while it was down. It made every key's release matter, and with it a
  rule for a hold let go too soon, a second chord that could collide with
  the first, a recording that had to remember which key started it so the
  other's release could be ignored, and shortcuts that could not be let go
  and held again while a key was down. A press to start and a press to
  stop says the same thing with one key. Also refused: the Fn key or a
  modifier alone, which the system's shortcut API cannot hold; they need
  a raw keyboard listener, which Whispering had and deleted
  ([history](../../docs/history.md#2026-07-09-global-shortcut-dropped-global-shortcuts-are-plugin-chords-only-and-the-fn-key-and-go)).
- **Rust works out which keys to hold; no window does.**
  `shortcuts.rs` holds them when the app starts, when `settings_update`
  writes (from the file read again after the write, under the shortcuts'
  own lock, so of two at once they follow the last write to land, as the
  file does), and when the microphone says whether a cancel would do
  anything. So a shortcut works with the main window closed, reloading,
  or never opened. A settings file that cannot be read at startup holds
  the default shortcut, as a recording then uses the default microphone:
  the keys still record, and that recording's note says the settings
  could not be read. What could not be held is in the list of what
  dictation needs (`needs_list`). Keys the system would not let go of are
  asked for again at every call until it does, so Escape is not left held
  by one failure. The cost: a shortcut edited in `settings.json` by hand
  is held from the next settings change made in the app, or the next
  launch, not when the window comes back. Every other setting edited by
  hand still applies to the next recording.
  Refused: the main window's layout reading the settings, working out the
  keys and Escape, and naming them for Rust to hold (`shortcuts_set`),
  which left no shortcut until that page had loaded and wrote in the page
  what the microphone already knows; holding the shortcuts again from
  the settings a recording reads as it starts, which could hold what a
  `settings_update` had just replaced; and watching
  `settings.json` for a hand edit, a file watcher for a rare edit.
- **Choosing a shortcut leaves the global shortcuts held.** While the
  shortcut button reads the next key press, pressing the current
  shortcut records as it always does: the pill shows it, and Escape
  throws it away. Refused: letting every shortcut go while the button
  reads (`shortcuts_pause`, removed), which needed a command, a resume
  whenever the page loaded again, since a page that paused them could
  be gone before it said so, and a watch on the button scrolling out of
  sight, all to spare a recording the person sees and cancels with one
  key.

### Cleanup

- **One dictionary per transcription, one replacement pass before delivery.**
  The worker reads `dictionary.txt` alongside the audio. Only bare lines
  guide recognition. Keeping replacements local means a text expansion
  never becomes a model suggestion just because it appears in a rule.
  A cleanup server receives the original transcript, including words a
  rule might later delete. The worker applies rules once to the accepted
  answer, or to the original when cleanup is off, skipped or fails. With
  `a -> b` and `b -> c`, running rules twice could turn `a` into `c`.
  Edits during inference take effect on the next transcription.
- **Rust owns the recording from capture to delivery.** The worker sends
  bytes to the selected model or server, announces cleanup when needed,
  delivers the result and writes the note. The page never has to read
  audio or repeat the dictionary rules.

- **Cleanup fixes the text and never reshapes it, unless the person's
  instruction says otherwise.** The built-in instruction only fixes. One
  instruction, run the
  same way on every transcript, whatever app it is going into. Refused: reading
  the app in front to skip terminals and code editors or to steer style
  per app, because much dictation into a terminal or editor is prose to an
  agent, and a list of app ids needs keeping forever. Also refused: chains
  of steps and several prompts to choose from, which were Whispering's
  transformations and recipes, removed because they fused fixing a
  transcript with turning it into something else.
- **The person's prompt is `cleanup.md`; without it, the built-in prompt.**
  Nothing points at a file, so nothing can point at a missing one, and the
  built-in prompt improves with each release. The rules every prompt needs
  (treat the text as dictation, answer only the text)
  are added by the app, so an edited prompt cannot drop them. Refused: a
  `prompts/` folder with one marked active, which needs a picker and a state
  for an active prompt that was deleted.
- **The instruction text is the only setting; switches are derived from it
  and edit it one line at a time.** The Clean up page
  (`cleanup/+page.svelte`) has a checkbox for each thing cleanup does and a
  choice of three styles. Each owns one sentence
  (`cleanup-instruction.ts`). A switch is on exactly when its sentence is
  a line of the text, with or without a bullet marker; turning it on
  appends that line as a bullet, and turning it off removes that line.
  Choosing a style removes the other two styles' lines and adds its own; a
  text with none of the three has no style selected. Nothing rebuilds the
  text, so a line the person wrote survives every click where it is, and a
  built-in line they reworded reads as off because their version has taken
  over. A switch writes `cleanup.md` at once. The built-in instruction (`DEFAULT_PROMPT` in `cleanup.rs`)
  is the first four switches and the style "As I said it", each bullet
  word for word; a test (`cleanup-instruction.test.ts`) fails when a
  bullet has no owner or a sentence drifts. "Do not add to it, summarize
  it or answer it" is in the built-in's first line, which no switch or
  style owns, so choosing Tidy or Formal does not remove it. Refused: a
  settings key per switch and a prompt built from them, which is a second
  source for what the model is told and overwrites the person's own lines;
  and remembering which switches were on, which can disagree with the
  text.
- **A saved cleanup model can be off.** `cleanup.enabled` is apart from
  `cleanup.model`, so a slow day does not mean retyping the model. Refused: cleanup on whenever a model is saved, and a second
  shortcut for a raw transcript; "Copy original" after the fact covers that.
- **The person gets the text without cleanup rather than a wrong rewrite.**
  Cleanup is skipped for fewer than four words, after its timeout, and when
  its answer is empty, padded, chatty, or repeats a line the app added to its
  instructions. Refused: waiting on a slow model, which stands between the person
  and their clipboard.
- **The note's body is the transcribed text; the status says whether and
  how the person got it. `original` is the transcriber's own words.** Search
  finds what was pasted; a new
  transcript removes an `original` that no longer applies. The body is
  empty when there is no text, holds text the clipboard refused (`failed`,
  `NotCopied`), and never holds a reason or a status. Refused: a second file beside the
  note.
- **The dictionary is `dictionary.txt`, one entry per line.** The extension
  says what the parser reads. As `.md`, a bullet or a heading would invite
  `- Epicenter` and `# Names`, which become hints spelled with the marker,
  and a Markdown view runs the lines together. Prose for a model is
  `cleanup.md`. Refused: `dictionary.md` with list and heading syntax
  stripped, a second syntax to keep.
- **The dictionary and the prompt are plain text files with one editor.**
  `TextFileEditor.svelte` edits either, by the name it has in the folder
  (`TextFile` in `files.rs`); a missing file falls back to an empty
  dictionary or the built-in prompt, and saving text equal to the built-in
  deletes the file so it keeps following the built-in. Both are edited on
  the Clean up page and nowhere else; the cleanup switches are
  controls the page hands the editor, which only replace its draft.
  Refused: a module and form per file.
- **Only Rust reads and writes the app's folder, and the page has no file
  system permission.** The page reads, saves and deletes the two text
  files through `text_file_read`, `text_file_write` and
  `text_file_delete`, which take one of the two names and no path. No
  command takes a path in the folder, so there is none to check: the size
  on the Storage page is `recordings_size`, which takes nothing.
  `recording_reveal` takes an ID and whether the row has words. Rust
  chooses the matching file in `recordings/`, falling back to the other
  file if one has gone. The worker keeps `working/` private. A save
  goes to a temporary file, is flushed to the disk and renamed over the
  old one, as a note's and the settings' are (`files::replace`). The file
  system plugin is not installed. Refused: the page writing files through
  that plugin beside Rust, a second writer of one folder, which needed
  five permissions, a scope set at startup, and a path check written once
  in TypeScript and again in Rust.

### Screens

- **A main-window screen reads dictation and changes a recording through
  one `DictationView` from context.** The recording detail asks Rust to
  transcribe a saved recording again (`recording_transcribe`); deleting
  one while it is transcribed is refused in Rust, and the toast
  says why. The view's `microphone()` is the microphone as
  Rust last said it is, with its level and whether it hears only silence
  while it listens; the shortcuts never pass through the page.
- **A window acts on what it shows.** Start is safe to repeat. Stop and
  Cancel name the recording on screen. Rust checks its ID in the same
  queue that handles shortcut and CLI presses, so a late click cannot
  affect the next recording. Only the CLI and shortcut can toggle.
  The shared `Palette` lists pages and available commands. Type `>` for
  commands alone. Rust owns the recording shortcut and copying the
  latest transcript. The palette asks Rust when pressed. Subscribing to
  the whole list made each dictionary save reread every recording.
  The Copy button and keyboard shortcut copy only the selected words,
  skipping the player time and headings. History takes a snapshot of
  the selected passage before palette search takes focus. It adds commands
  for the open item or the checked rows using the page's playback, copy,
  transcription and deletion handlers.
  Empty selection has no target. Changing pages, sessions or selected
  IDs ends the choice. Closing the page removes its commands.
  A separate dispatch table used to repeat names already present on
  the native commands. The page now calls those commands directly.
- **Results show with the recording, where they can be read again.**
  Home's Latest card and rows, and the rows with no text and the opened recording in History, show the result
  from `recordings_list`. Every change to the folders emits
  `recordings-changed`, and the screens fetch the list again; the step the
  event may carry is the pill's alone. Refused: an id on every change,
  which no window read. A row with
  no text leads with the result's words and icon. Results survive a
  restart in the note. Audio with no note says "No transcript". "Copy
  original" is offered where cleanup changed the text. The pill shows the
  newest recording's last step. A failure with no note shows on the pill
  and in a banner until dismissed or the next press. That failure carries
  a name, the cause's message and any microphone ending. A press that
  found no microphone at all links to the microphone's settings. A clean
  delivery leaves the pill in under a second, one that went out another
  way than asked or a recording with nothing to transcribe in six seconds,
  and a failed step stays until clicked or the next press. The pill is at
  most 256 pixels wide. Whispering's own reasons fit there. A server's
  error can be cut. Clicking opens the recording or fix, where the full
  reason can be read. `showResult` in `result.ts` gives each result its
  words, tone, reason and fix. In the window only the icon carries the
  tone. Toasts are for actions clicked in the main window, such as copying
  from the palette and saving settings. Refused: toasting outcomes, which
  repeats the pill or goes unseen while the main window is hidden; and
  keeping the recording's result only in memory, which loses it on
  restart.
- **A shown reason is one short sentence, and the banner is at most two
  lines.** A result is a title and at most one reason, short enough for
  one line at the banner's width (about 60 characters). `result.ts` holds each
  result's title, the status's name and what its problem adds to it, and the
  reason under it is the recording's `reason`, the cause's own message,
  or ours for a problem that has none, such as the microphone's. A
  recording has one problem and so one reason. When the microphone ended a
  recording and saving it then failed, the reason is the
  microphone's cause alone. "Audio kept" is true there too: the recorder never
  deletes what reached the disk, so the recording stays as audio with no
  note. Text Whispering does not word
  (a server's or the system's error) can run longer: the banner cuts it
  to its one line, whole on hover, and Home's row and an opened recording
  in History wrap it.
  Refused: joining every reason into a paragraph, which made a three-line
  banner that read choppily.
- **Whispering's words are the microphone, the press and the recording**
  (2026-12-07). The microphone is what is happening now: idle, opening,
  listening or closing. A press is what starts and stops it, and may come
  to nothing. A recording is what a press makes and keeps, the audio and
  its note, including one still under way. Refused: "take", a third word
  that slid between the live microphone and the saved recording.
- **Every state dictation can show is one development page, drawn from
  plain data.** `States.svelte` gives the real `Pill`, `ResultAlert` and
  `RecordingRow` the samples in `result-samples.ts`, whose tables are
  keyed by status, the names of the failures that make no
  recording, and a recording's steps, so a new one does not compile
  until it has a sample and is then on the page. Which problems each status
  is shown with is that table's own list of what the worker writes. It needs no microphone
  and no made-up dictation, because `showResult` and the pill's drawing
  read nothing live. The layout shows it at `/?states`, reached from the
  palette, behind `import.meta.env.DEV`, so a release build drops the
  import and holds none of it. Refused: a route, which a release would
  still list and build; and a second `DictationView` to feed the screens,
  which had to be kept in step with the real one.
- **The sidebar holds four places. Settings lists its own sections.** Home,
  History, Clean up and Settings, with a mark on Settings while dictation needs
  something set there. A narrow window folds the sidebar to icons.
  Refused: every section in the sidebar, which made it read as a control
  panel.
- **Settings is one page, and each section is an anchor on it.**
  Transcription comes first so a new user can choose a model immediately.
  `settings-sections.ts` names the sections; a fix, the pill and the
  palette link to `/settings#microphone` through `sectionHref`, which does
  not compile for a section that is not there. The list beside the
  sections (a row above them on a narrow window) stays in view and is
  made of plain `Button` links. Each stays reachable by Tab in either
  layout. A navigation `List` would require Up and Down in a horizontal
  strip. No script scrolls the page: a click is the browser's own
  jump to an anchor, a smooth scroll because `Page` asks for one unless
  motion is reduced, and SvelteKit scrolls to the element an address names
  after every navigation, so a link from Home, the palette, or the pill
  with Settings already open lands on its section. `+page.ts` reads the
  model list first, so the section is not pushed away as the list above it
  arrives. Nothing in a section may work only because it is on screen:
  every section is on screen whenever Settings is.
  Refused: a page per section (until 2026-12-07), five pages of a few rows
  each that needed a click to see the next; and marking the section being
  read, with a highlight that slid between items as the page scrolled,
  which was built and cost a scroll listener, measuring and a padded last
  section for a mark the headings already give.
- **The microphone is tested by a button, never by opening Settings.**
  The Level row's Test opens the microphone a recording would use and
  shows its level; Stop closes it. The test also ends when a recording
  starts, when the window is no longer in front, and on leaving Settings,
  so the system's microphone light is on only while a person watches the
  bars. Refused: the meter running whenever its section shows, as it did
  on a page of its own, which on one page would hold the microphone open
  whenever Settings is; and running it while the section is in view, which
  in a tall window is the same thing.
- **Whispering builds its screens from the same controls as Home.**
  Import `@epicenter/ui/theme.css` once in `src/app.css`.
  Whispering owns its palette, the deep navy surfaces included,
  and keeps the shared keyboard focus ring. The microphone light, waveform,
  floating pill and audio player belong to the recorder. The sidebar and
  History use the same `List` and `Row` as Home, so keyboard and focus
  fixes reach both. A second component library used to live in the app.
  Its Copy buttons now use `Button` or `IconButton` and the same clipboard
  feedback as the keyboard. Downloads use native progress bars.
- **The frame is the window, and a page scrolls inside it.** The sidebar
  frame is pinned to the window's edges and is its one `<main>`; `Page`
  is the one element that scrolls on Home and Settings, and History
  scrolls its list between its toolbar and the window's bottom. Refused: sizing the frame with a
  viewport unit and giving each page its own `<main>` and scroll classes,
  which let the document scroll under the page and showed two scrollbars.
- **A change of page is the browser's view transition, and only what both
  pages show moves** (2026-12-07). `onNavigate` in the main window's
  layout runs each navigation inside `document.startViewTransition`. A
  page's name (`page-title`, in `PageHeader`) and the newest three recordings,
  which Home's Latest card and the top of History both list, move to
  their new place; the rest of the window cross-fades, in 200 ms because
  the window takes no clicks while it runs. A row carries its recording's name
  only when told to `travel`, so History names three rows however long
  its list is, and no name is on a page twice. A new hash or `?id=` on the
  same page does not animate: a section in Settings is the page's own
  smooth scroll, and opening a recording, or stepping through the list
  with the arrow keys, would hold the window still for each step. Arriving
  at a section from another page does not animate either, since the page
  is already scrolling to it. A webview without the API, and a person who
  asks for less motion, get the next page at once. A moving piece is drawn
  without its scroll area's edge, so a newest row scrolled out of the
  list, or a title scrolled off the top, slides in from beyond it.
  Refused: a transition library, a component wrapping each page, or
  timing set per page; a name on every row in History, thousands of
  names for the three that can match; and taking the name off whatever is
  scrolled out of sight before each change, more code than that edge is
  worth.
- **Cards share their finish and keep their own layout.** Whispering's
  `.card` sets the corners, colours, edge and shadow once. Each caller
  controls spacing and clipping so a recorder can fill its card and a
  settings group can separate its rows without extra wrappers.
- **Every page opens with its name and one line about it, and a setting
  is a row in a card.** `SettingsSection` is a heading over one card (a
  smaller one, or none, under a section's own heading in Settings);
  `SettingsRow` puts what a setting is on the left and its control on the
  right, with a switch for on or off. Refused: forms of stacked fields
  straight on the page, which gave each settings page its own shape.
- **Home opens with the recorder and the latest words.** Once there is
  text, a line below Latest counts words, days and pace from the recordings.
  Three cards above the microphone pushed the newest text out of view.
  Under the
  recorder, one line names what transcribes, says whether recordings are
  cleaned up and by what model, and that the text is copied: "Parakeet on
  this computer · Cleaned up by gpt-4o-mini · Copies to the clipboard".
  The first part links to Settings' Transcription section and the second
  to Clean up. While dictation needs something, the needs take the first
  part's place and the line says only the clean-up part. Refused: a line
  each for transcription and cleanup with a "Change" and an "Edit" link,
  two grey lines for one fact about a recording.
  Also refused (2026-12-09): a Home of status only, and no Home at all with
  the window opening on Recordings. The owner opens the window, presses its
  record button and reads the numbers, so all three stay.
- **A setting saves itself, except a server's three fields.** A switch,
  a choice in a list and the shortcut are written as they change. The
  instruction and the dictionary are written a moment after typing stops
  (600 ms), when the box loses the keyboard and on leaving the page; a
  tick or a style is written at once. Nothing says "saved": only a write
  that fails is said. Once typed in, a box shows what was typed and not
  the file read back. The two text files keep their writes in order
  (one mutation scope, `queries.ts`): a box saves as a person types, and
  an older save landing after a newer one would undo the newer text with
  no sign. Settings take no turns: two changes in the same instant lose
  one, and the lost one shows, since it flips back on screen. The two server
  forms (transcription, and clean up's model) keep a Save button: an
  address, a model and a key only work together, the key goes to the
  Keychain, and half of them written as typed would send the next
  recording to a server that is not there. Refused: a Save button under
  each text box, which left a ticked box unsaved until a second click;
  and a toast for each write, which is noise at every pause.
- **Clean up is one page of its own, beside Home and History.** From
  the top: the on and off switch with the model and its server's host, the
  instruction with its switches and style, the dictionary, and last the
  chat model, server URL and API key, which are set once. With no model
  saved there is no switch or instruction; the model form comes first and
  the dictionary stays, because it applies to every transcript with or
  without cleanup. Cleanup keeps its own server address and key: a person
  may transcribe with one provider and clean up with another. Home only
  says "Cleaned up by" the model, "Clean up is off" or "Not cleaned up",
  as a link to the page. Refused: a card on Home that opened the editors
  under the recorder, which was tried and made Home a second settings
  page; and the model form under Settings with the rest elsewhere, which
  split one subject over two places.
- **The microphone picture is the record button, and the voice is the
  only motion.** It sits centred in the card under a soft light; recording,
  the light turns red and brightens with the voice, and bars ripple out
  from both sides of the microphone, each one a moment behind the one
  before (`VoiceWave`). Refused: a ring or a badge around the picture,
  which read as decoration on a finished object; an icon on a tile, which
  any app could have; and the picture alone on an empty page.
- **Home says what is wrong once, in words.** A missing setup is one line
  under the recorder, and the sidebar only marks Settings. Refused: a card,
  a status count and a summary line saying the same thing three times.
- **The first run is Home while the chosen model is not downloaded.** One
  button downloads it, with its progress, and the recorder returns when
  the file is there. Home reads this from what Rust says dictation needs,
  worked out from the settings and the disk each time, so removing the
  model brings the panel back. The default in Rust settings also marks
  the recommended model in the picker. In Settings, only Use changes
  the selection. Switching on download completion could override a newer
  choice and show live text unexpectedly. Refused: a
  wizard of steps, and a "set up" flag in `settings.json`, which can
  disagree with what is on disk.
- **Every window can call every app command, and one list names them.**
  `commands()` in `main.rs` is the one list: it is what the app registers
  and what the page's bindings (`bindings.gen.ts`) are generated
  from, so a command cannot be registered without being typed. The app
  declares no command permissions (`build.rs` passes no `AppManifest` and
  there is no `permissions/` directory), and Tauri then lets a local
  window call any app command and refuses them all to a remote page. The
  capabilities grant only the core's and the plugins' permissions, which
  stay per window: the pill gets events and no recorder, models or
  clipboard. Refused: a permission per command and a smaller set for the
  pill, which named each command in four places (`main.rs`, `build.rs`, a
  capability and a generated file) with a test to keep them equal, to
  fence off a window that loads the app's own page.
- **A live transcript is a local preview for one recording.** Only the
  pill gets the tail of the current hypothesis, tagged with the recording
  ID. Closing the microphone clears it. The controls stay at the same
  height as the window grows upward. The worker still transcribes the
  finished WebM because the stream can miss opening words. Only the
  worker applies replacements and cleanup, writes History and delivers
  text. Using a preview as the final would also make a slow preview or
  a dropped chunk affect what a person pastes.
- **The pill is always on and runs in its own window.** It shows failures
  while the person works in another app. It shares the main window's
  `dictation.svelte.ts` view of the microphone and result. Stop and Cancel
  call `microphone_press` directly, so they work while the main window is
  closed or reloading. On a Mac, a non-activating panel lets Stop leave
  focus with the app being dictated into. Clicking the pill calls
  `main_show`, the same Rust code that brings the main window forward for
  a Dock click or a second launch. The main window follows the route Rust
  sends. Refused: an always-on-top window that activates on every click,
  a second copy of dictation, and focus steps in the page that needed
  window permissions.
- **History lists recordings by day, newest first.** Search filters the
  list while the open transcript stays readable. The list draws 100 rows
  at a time. Home and the pill link to `/recordings?id=…`.

### Cache

- **`queries.ts` is the only cache, and every write refreshes every query.**
  Only screens that use the recording list subscribe to it. That keeps
  dictionary edits from rereading History on the Clean up page.
  Refused: a list of queries to refresh on each mutation, which goes stale as
  screens are added.
- **`app` in `queries.ts` keys each read and write once, and a screen says
  which it is where it uses one.** `query(app.settings.read)` watches and
  `mutation(app.settings.update)` writes, the same two helpers a home's
  page uses on its actions. A write goes through `mutation`: a plain call
  such as `app.settings.update(change)` skips the client, so the refresh
  above never runs. Refused: a `...Queries` and a `...Mutations` object for
  each resource, which declared read or write where the commands were
  listed and gave every resource two names.
