# Whispering

With Whispering running on your desktop, press a shortcut in any app,
speak, then press it again. Whispering copies the text to your clipboard
or pastes it where you’re typing.
You can dictate offline after downloading a local model. You can also
choose a transcription server and optionally have a chat model clean up
the text.

Whispering needs no account. Search your recordings in **History**.
On desktop, **Open folder** shows [the SQLite library and its audio](#what-it-stores).
The [browser version](#use-whispering-in-a-browser) has its own separate library.

If the desktop app cannot save a transcript, open **History** to copy
the unsaved text, try saving again, or discard it. Retrying a save only
writes to SQLite. It leaves the clipboard alone and refuses to overwrite
a changed row. Closing the Mac window keeps Whispering running. Save or
discard every unsaved transcript before quitting. A crash or forced quit
can lose unsaved text.

## Run the desktop app

Run the desktop app from the repository root:

```bash
bun run --filter './packages/*' build
bun dev:whispering:desktop
```

Tauri loads its windows from Vite on port 1420 in development.
For a development build, macOS attributes microphone access to the terminal that
started Whispering. Allow that terminal in System Settings → Privacy &
Security → Microphone.

## Use Whispering in a browser

After building the workspace packages above, run `bun run dev` from
`apps/whispering` and open <http://localhost:1420/>. To preview a build,
run `bun run build` then `bun x vite preview` and open the URL it prints.

Home, History and Settings use the same screens as desktop. On Home,
choose **Start recording**, allow microphone access, then **Stop recording**. Keep the
tab open until saving finishes. If saving fails, use **Retry save** in
that tab. Open a recording to play or download the WebM, write and save
a transcript, copy text or delete the recording. Search matches saved text.

**Transcribe** is optional and manual. In **Settings → Dictation**, enter
the full URL of an OpenAI-compatible endpoint that accepts `whisper-1`
without a key. Use HTTPS or loopback HTTP. A cross-origin server must allow
requests from this site. After confirmation, Whispering sends the audio
and saved spelling hints. It applies dictionary replacements locally.
The result is saved in History. If you already have a transcript, you can
review the new text before replacing it. Reloading clears the URL.

The browser needs access to its origin private file system (OPFS) to save
the library and dictionary. A different browser profile, host, scheme or
port has a different library. Desktop shortcuts, local models, automatic paste and
desktop retention settings do not apply. Clearing site data or browser
storage eviction can remove the library. Download audio and copy any
text you want to keep.

### Hosting the browser version

Serve the entire `build/` directory over HTTPS or on localhost, including
the worker scripts and WebAssembly assets. Vite sets these response headers
in both development and preview. Configure your static host to send them
too, including on HTML and worker responses.

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

The Turso worker uses `SharedArrayBuffer`. Without cross-origin isolation
(`window.crossOriginIsolated`), the library cannot open. Serve the worker
from the same origin with a JavaScript MIME type and the Wasm binary as
`application/wasm`. Keep both out of HTML fallback routes. Recording also
requires a browser with `MediaRecorder` support for `audio/webm`.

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
uses the usual History retention settings. A successful command means you
received the text even if saving it to SQLite failed.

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
trusted HTTPS address of your Epicenter. Check that `epicenter --help` lists
`--url` and `--stdin`, and that your Epicenter has a `capture` app with an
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
to succeed before contacting your Epicenter, save this as `capture.ts`.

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

For other languages, open **Settings → Dictation → This device**
before downloading. Choose **Download**, then **Use** for the model you want.
Parakeet TDT v3 (485 MB) detects the language and transcribes when you stop.
[Nemotron Unified](https://huggingface.co/handy-computer/nemotron-labs-unified-asr-0.6b-gguf)
detects 25 languages and offers a live preview (740 MB).
[SenseVoice Small](https://huggingface.co/handy-computer/SenseVoiceSmall-gguf)
(253 MB) automatically detects Mandarin, Cantonese, English, Japanese and
Korean. It transcribes when you stop. For best results, keep each recording
under 30 seconds.

With either Unified model, **Live transcription** shows the last few lines above the
recording controls. Lighter words can change as you speak. Turn it off in
**Settings → Dictation** to keep words off screen. The choice applies
to the next recording.

A short recording may end before words appear. If the computer is busy,
the preview can stop while recording continues. When you stop, Whispering
transcribes the whole recording, applies your cleanup settings and copies
the result once.

## Dictionary

In **Settings → Dictionary**, enter one entry per line in **Dictionary on this device**.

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

## Shared preferences

In **Settings → Dictionary → Shared preferences**, choose a source.
**None** uses only this device’s files. Connecting an account does not
turn sharing on. With Cloud connected, you can still view and edit its
dictionary while **None** is selected. Saving there changes the shared
copy, not this device’s dictionary.
**Your Epicenter** and **Epicenter Cloud** each share a dictionary and
a cleanup prompt. Local rules win on the same phrase. A local `cleanup.md`
replaces the shared prompt. Whispering never saves the combined result
back to either source.

### Epicenter Cloud

In **Settings → Epicenter account**, choose **Connect Epicenter** and
enter the code in your browser. Choose **Intelligence** for cleanup,
**Shared preferences** for your dictionary and cleanup prompt, or both.
Selecting both Cloud features in Dictation and Dictionary before connecting
also gives you one code. Selecting just one requests only that permission.
Rust keeps each credential in the
OS credential store. The account panel reads the last known permissions
without requesting the keys. Using Intelligence or refreshing Cloud preferences
can still prompt for access, especially after replacing a development build.
Recording history and audio stay on this device.
Choosing a transcription server sends audio to that server. Choosing a
cleanup service sends the transcript and instructions to that service.

Use **Settings → Epicenter account** to disconnect either permission.
In **Settings → Dictionary**, you can edit the shared dictionary and prompt.
The app fetches preferences when you connect Data, select Epicenter Cloud,
start with Cloud selected, or choose **Refresh**. Dictation reads the last
confirmed local copy. Edit either field and save it explicitly. Drafts
stay in this device's webview storage under the account that wrote them.
Reconnect to the same account to resume. Save sends the value you started
from so a concurrent change prompts review. Refresh after an uncertain save.

### Your Epicenter

Choose **Your Epicenter**. In **Settings → Dictionary**, enter your trusted
Epicenter address and choose **Connect**. The host needs the Whispering
`get` and `write` actions for Records. Use HTTPS, or HTTP on loopback.
Only connect to a server you control. Its rules affect pasted text, spelling
hints sent for transcription and instructions sent to your cleanup provider.

Whispering reads both preferences on connection, on startup with this source
selected and on **Refresh**. Dictation uses the last confirmed copy offline.
Save each preference independently. If it changed elsewhere, compare your
draft with the latest version. Refresh after an uncertain save.

**Disconnect** removes the confirmed copy from this device. Your local files
and unsent drafts remain. Reconnect to the same address to resume editing.

## What it stores

On desktop, **History → Open folder** opens Whispering’s local data directory.
For a release build, look here on each system.

| System | Folder |
| --- | --- |
| macOS | `~/Library/Application Support/so.epicenter.whispering/` |
| Windows | `%LOCALAPPDATA%\so.epicenter.whispering\` |
| Linux | `$XDG_DATA_HOME/so.epicenter.whispering/` (usually `~/.local/share/so.epicenter.whispering/`) |

**Back up the database and the audio together.** Finish processing, resolve
unsaved transcripts and quit Whispering completely. Copy the whole data
folder to a separate location. Keep `whispering.sqlite`, any accompanying
SQLite journal or WAL files and `recordings/` from the same backup together.
The database holds the transcripts and outcomes. The audio files alone
cannot restore them. To keep just one passage, copy it from History before
deleting the recording.

```txt
settings.json           one key per setting: what transcribes, the microphone, shortcuts, output, cleanup
epicenter.json          optional Epicenter account and grant metadata
cloud-prefs.json        last confirmed Cloud dictionary and cleanup prompt for one account
home-dictionary.json    last confirmed dictionary and prompt from Your Epicenter
whispering.log          what went wrong that no screen says, one line each
dictionary.txt          words to spell as written, and `heard -> written` fixes
cleanup.md              your own cleanup instruction; without it, the built-in one
whispering.sqlite       recording times, durations, transcripts and outcomes
recordings/<id>.webm    the recording's audio
```

### Retention and recovery

By default, recordings stay until you delete them. Choose a time limit
in **Settings → Storage → Keep recordings** and Whispering asks before
deleting any older recordings it finds. It applies the limit again on
launch without asking.
Deletion removes the database entry, audio and any Markdown file imported
for that ID. The limit also applies to recovered audio and imported text.
The limit skips active recordings, unsaved results and unknown dates.

Audio stays in its original file from the first write. Stop queues transcription
in memory. If Whispering quits during capture or processing, open **History**,
select the audio, and choose **Transcribe**. For a retry with an existing
transcript, choose **Transcribe again** from the recording menu. Restarting
never sends audio to a model, copies text, or pastes it. An interrupted file
can be incomplete. The usual local retention setting applies.

### Inspect the desktop library

Open `whispering.sqlite` read-only in a SQLite viewer, or run this from
the data directory with the SQLite CLI installed.

```sh
sqlite3 -readonly whispering.sqlite 'SELECT recorded_at, seconds, transcript,
  original_transcript, audio_path, id
FROM history ORDER BY recorded_at DESC, id DESC LIMIT 10;'
```

The [`history` view](library.sql) shows saved rows. `recorded_at` is UTC
when the ID contains a timestamp. `seconds` rounds the duration to tenths.
`audio_path` is the expected path relative to the data folder. A transcript
can outlive its audio file, and interrupted audio can appear in the app
before it has a row. For the latest saved outcome, look up the same `id`
in the `recordings` table. Recovered audio can have a null `status`.

| `status` | The text | `problem`, when there is one |
| --- | --- | --- |
| `transcribed` | kept without copying, including command output | `NotCleaned`, or the microphone's |
| `pasted` | paste keys were sent (insertion unconfirmed) | `NotCleaned`, or the microphone's |
| `copied` | reached the clipboard | `NotPasted`, `NotCleaned`, or the microphone's |
| `kept` | no new text was made | always one: `NoSpeech`, `NoTranscriber`, or the microphone's |
| `failed` | did not reach you | always one: `NotTranscribed`, `NoKey`, `NoModel`, `NotCopied` |

A recording that ended unexpectedly can report `MicrophoneDisconnected`,
`MicrophoneAccessOff`, `MicrophoneStopped` or `DiskFull`.

`duration_ms` is the duration in milliseconds. When cleanup or dictionary
rules change the words, `original_transcript` holds the transcriber's
version. Transcribing again replaces both versions if it produces new
text. Otherwise it keeps both. `problem` identifies the reported issue
and `reason` can include a server or system message.

### Settings and models

`settings.json` is one flat object. A fresh install has no file and reads
every key at its default; the keys, their types and their defaults are the
`Settings` struct in [`settings.rs`](src-tauri/src/settings.rs). A save
writes the keys in alphabetical order, and a key you add that Whispering
does not know stays in the file.

Desktop models live in the Hugging Face cache
(`~/.cache/huggingface/hub`), which other apps on the computer share.

Whispering keeps server API keys in the system credential store
(Keychain on macOS).

## History

Search your transcripts in **History**. Open a recording to play it,
transcribe it again or copy its words. **Edit transcript** saves corrections
to History without changing the clipboard. If the text changed since you
opened the editor, copy your draft before closing; saving won't overwrite
the newer text. In the **…** menu, choose
**Show in Finder** on Mac or **Show in folder** on Windows and Linux.
This selects the audio file when available, otherwise the shared
`whispering.sqlite` file for a saved entry.
You can also find this command in the palette while the recording is open.

Select a passage in the transcript
or **Original transcript** to copy just that part. In the command palette
(⌘K or Ctrl+K), **Copy latest** always checks the newest recording,
even when an older transcript is open. If the newest recording is still
being transcribed, the command tells you it is still in progress.

### Finding text saved in earlier builds

**Earlier builds using this data folder.** On the first successful import,
Whispering reads `recordings/<id>.md` files into SQLite, even if the audio
is missing. It leaves the originals in place. Edits or new Markdown files
there no longer update History. Keep separate copies of originals you
want to preserve beyond retention. Check `working/` for older audio that
could not be moved into `recordings/`.

**Whispering 7.** Its files stay in the separate `com.bradenwong.whispering`
folder. If setup finds them, **Where are my Whispering 7 files?** can
open their location. They are outside the automatic import.

**Previously kept passages.** Choose **History → Open folder**, then open
`Kept/data/dictations/`.
Each saved passage is a Markdown file you can open with a text editor.
Back up the whole `Kept/` folder, including its hidden `.epicenter/`
directory with connection details and delivery receipts.

Whispering leaves those files in place. It no longer sends copies or
retries deliveries. If you were waiting for a delivery, check the
destination directly. Any copies already delivered stay there.

## Code layout

Each layer imports only from the layers below it.

```txt
library.sql                  recordings table and history view shared by desktop and browser
src/
  app.css                    the shared Epicenter styles, then Whispering's own colors
  routes/                    screens: read through queries, write through mutations
    +layout.svelte           shared application shell
    Pill.svelte              the pill as it is drawn, from plain data
    ToneIcon.svelte          the mark for how a result reads, on the pill and in the main window
    pill/                    the pill's own window; shows what Rust says, and presses the microphone
    (app)/                   the main window (a route group: no part of any address)
      +layout.svelte         the sidebar frame; sets the real DictationView, with what Rust says dictation needs
      +page.svelte           Home: the recorder, what dictation needs, the latest recording
      Introduction.svelte    Optional setup and practice outside the sidebar
      ShortcutPractice.svelte  One private reply to the configured global shortcut
      CommandPalette.svelte  searches grouped actions and pages with ⌘K or Ctrl+K
      navigation.ts          names and routes shared by the sidebar and the palette
      States.svelte          development only: every state dictation can show, at `/?states`
      recordings/            History and the recording reader (`HistoryDetail`)
      Page.svelte            a page that scrolls as one column, under its name
      PageHeader.svelte      a page's name and the line under it
      settings/              Settings: one page (`+page.svelte`) with its list of sections, and one file per section, built of SettingsSection and SettingsRow
  lib/
    recordings.ts            selects one backend per window
    recordings.tauri.ts      native recording commands and audio URLs
    recordings.browser.ts    browser history operations, downloads and transcription
    library.browser.ts       browser database and WebM files in OPFS
    capture.browser.svelte.ts microphone lifecycle and retry after a failed save
    dictionary.browser.ts    browser dictionary file, spelling hints and local corrections
    transcription.browser.svelte.ts  session-only URL and consented HTTP transcription
    actions.ts               recording commands and the words each Copy action targets
    selection.ts             clips a selection to the transcript and original paragraphs
    dictation-view.ts        what a screen may know about dictation (`DictationView`)
    dictation.svelte.ts      the microphone as Rust last said it, for both windows, and what the pill says once a recording stops
    result.ts                words for progress and outcomes (`Step`), or a press that made no recording (`NotRecorded`)
    needs.ts                 pure rules: the words and the fix link for each thing dictation still needs (`Need`)
    settings-sections.ts     the sections of Settings and the address of each (`/settings#microphone`)
    result-samples.ts        one of every status, problem and failure, keyed by the types, for the states page
    bindings.gen.ts          generated from `main.rs`: every command, and the types and constants Rust shares; the page's one way to call Rust
    queries.ts               the cache: TanStack Query over the commands, models, and microphones
    model-downloads.ts       how far each model download is, for any screen
    models.tauri.ts          the transcription plugin's models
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
  recordings.rs              SQLite access, Markdown import and matching rows to WebM files
  microphone.rs              the microphone: its one state, what each press does, and handing a stopped recording to the worker
  worker.rs                  processes Stop and Transcribe in order, handles recovery and retention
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

## Check the browser library

From `apps/whispering`, run `bun --install=fallback checks/recordings.browser.mjs`
to exercise ordering, single-row reads and recovery. To test the shared
screens, start the [browser preview](#use-whispering-in-a-browser), then run
`bun --install=fallback checks/browser-history.mjs <preview-url>`. It uses
a synthetic microphone and intercepts transcription requests in fresh
Chromium contexts at desktop and phone widths.

## Check the desktop interface

From `apps/whispering`, run `bun run build` and then
`bun --install=fallback checks/history-copy.mjs` and
`bun --install=fallback checks/dictionary.mjs`. Both use Chromium,
fixtures and a simulated native bridge. Set `CHROME_EXECUTABLE`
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
`dictionary.txt` and the selected source’s confirmed dictionary for
preview and transcription. Append local lines after shared ones.
The last rule for the same phrase wins, even within one file. Bare
spellings stay independent of all replacements.
At each position the longest whole phrase wins. Read left to right
once so a correction cannot trigger another correction. Preserve formatting.
A deletion consumes an immediate comma and one following space or tab,
or one preceding separator before punctuation or a line ending. Writing a merged dictionary back
would make a removed shared spelling look like a permanent local entry.
The dictionary editor for your Epicenter stores drafts by HTTPS origin (loopback also accepts HTTP).
The origin identifies your Epicenter, so review it before reusing an address.
Requests never follow redirects. Refresh is explicit. An ordinary query
invalidation reads the disk copy. A save sends only the dictionary draft and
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
- **SQLite owns desktop transcripts and outcomes.** [`library.sql`](library.sql)
  defines the `recordings` table and the `history` view. The desktop uses
  `rusqlite`. The browser runs the same schema through Turso Wasm in its
  own storage. Sharing the schema gives both libraries the same columns
  without sharing any recordings.
- **List oldest first on both platforms.** Home takes the last three rows.
  History displays them newest first. Browser SQL orders by recording time,
  then ID. Copy latest reads the newest row, even when it has no text.
  Transcribe reads just the requested row before asking permission and uses
  that transcript as the base for the eventual edit.
- **Save browser audio before inserting its row.** If the tab closes
  between writes, `library.browser.ts` can pick up a nonempty WebM
  on the next open. Deleting reverses the risk. Mark the row `deleting`
  first so reopening finishes the deletion instead of recovering the file.
  Audio still in memory before **Stop & save** has no file to recover.
- **Import desktop Markdown once per database.** In `recordings.rs`, the
  first import reads regular `recordings/<id>.md` files, skipping IDs
  already in SQLite. IDs allow ASCII letters, digits, `-` and `_`.
  Unrecognized front matter falls back to the legacy `copied` outcome,
  preserving the body and any usable duration and original text.
  Creating `imported_markdown` and saving the rows commit together.
  A failed import can retry on the next open. Even an empty successful
  import leaves the table in place so stale files cannot replace later
  work. Its IDs identify which originals to remove on deletion.
- **Keep desktop audio in place from the first write.** Rust reserves
  the ID and creates `recordings/<id>.webm` exclusively. The timestamp
  in the ID survives a crash before the first database write. History
  combines rows and WebM files by ID so either can be found alone.
  On startup Rust adds missing rows for audio without guessing a duration
  or delivery outcome. Existing rows win.
- **Recover files without replaying jobs.** At startup `worker.rs` tries
  to hard-link older `working/<id>.recording.webm` and `working/<id>.webm`
  files into `recordings/` before removing the old names. A collision or
  failed link leaves the source in place and logs the issue. Only Stop
  and Transcribe enqueue work. The queue dies with the process, so a
  restart cannot resend old audio or paste words into a different app.
- **Keep progress in memory.** Rust's `Recording` describes a completed
  outcome. `recordings_list` returns `{ rows, unsaved, error }` together.
  Each row's `note` is the saved outcome, the current processing step or
  null. History hides captures until Stop. A queued or running retry can
  show the previous text while playback, retry and deletion are disabled.
  A listing error leaves unsaved results available separately. Settings
  uses `unsaved_list` to show recovery without reading saved transcripts.
- **A recording has at most one reported problem.** `Problem` in
  `recordings.rs` gives every outcome the same vocabulary. For delivered
  text the worker gives a microphone interruption priority over cleanup,
  then paste. A failed transcription or clipboard write reports that
  failure. Keeping `reason` separate lets the UI show the server or
  system message without searching it as part of the transcript.
- **Delivery and saving can fail independently.** If SQLite cannot save
  new text, Rust holds it in memory and hides the old row from History.
  Retrying the save checks the existing row against every field read on
  the first attempt. If the row changed, or Rust never managed to read
  an existing row, the retry refuses to overwrite it. Discarding releases
  the pending result without deleting the saved recording.
- **Manual Transcribe uses the settings at the click.** It can copy the
  result but never automatically pastes. A retry that produces no new
  text updates the outcome while preserving both transcript columns.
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
  flushed to disk and renamed over the old file (`files::replace`). Nothing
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
  does not know stays in the file. So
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
- **Count and delete by the same desktop retention rule.** A null
  `recordings.keepDays` disables automatic deletion. Otherwise Storage
  counts candidates before applying a limit and the worker checks on
  startup. Both use the union of database IDs and WebM filenames, without
  loading transcripts. Only IDs with a timestamp strictly older than the
  cutoff qualify. Rust skips active and unsaved IDs and checks again
  before deletion because a retry can start after the count.
- **Keep a failed deletion retryable.** Rust stages the SQL deletes,
  removes any imported Markdown original and the audio, then commits.
  A file error rolls back the SQL changes. A rollback cannot bring back
  files already removed, so a missing file counts as already deleted.
  A retention sweep can stop after earlier deletions have succeeded.
  In History, one confirmation runs one mutation for all selected IDs.
  Check each recording again before deleting it, continue past failures
  and report each refusal. Rust notifies windows once for the batch, not
  once per file. Otherwise deleting a day rereads History for every row.
- **The desktop API key lives in the Keychain and only Rust reads it.** The
  page sends a request and never holds the key. Refused: `localStorage` on
  the desktop, which is a plain file on disk and puts the key in the page.

### Engine and desktop

- **Home, History and Settings share one route tree.** `recordings.ts`
  checks `isTauri()` once. Importing the browser modules opens no storage.
  The first read or write starts Turso. Concurrent callers share that
  opening promise until close; a failed open can be retried.
  History supplies the confirmation dialogs. The upload keeps the exact
  approved URL and checks the original transcript before saving a reply.
  Browser recording and transcription failures use Wellcrafted's
  `defineErrors`; native Results keep the errors Rust already supplied.
  Microphone settings open and close the test meter. Model downloads use
  a progress channel in `src/lib/models.tauri.ts`.
- **The page calls Rust only through the generated commands.** `commands`
  in `bindings.gen.ts` is generated from the one list in
  `main.rs`, so a call's name, its arguments, its answer and its error are
  Rust's own, and a command renamed in Rust stops the page compiling. A
  screen reads and writes through `queries.ts`. Wellcrafted's `query` and
  `mutation` accept the generated Results directly. Keep Rust's error
  sentence intact until the screen shows it. A call no screen watches
  (a press) uses `commands` as it is. Refused: a module per group of commands that typed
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
  recording from `recordings/<id>.webm` after Stop or manual Transcribe.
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
  Copy stays in the palette. Other callers can query the `history` view.
  Settings stay editable as a file.
- **`dictate` can receive only a recording it started.** The microphone
  accepts the request only when idle. The reply travels with the job.
  Reading the latest transcript could return another recording. A caller must
  keep both sides of the socket open. Disconnecting before stop cancels
  that caller's microphone. The caller chooses what runs next. Whispering
  needs no command runner or executable settings.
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
  (a microphone that would not open, a queue that closed), which is why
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
    `cleaning`, never written) or how it ended (`note`). The `unsaved`
    flag tells the window when a save failed. A general refresh sends null.
    Rust emits `transcribing` before sending the job. A retry uses the
    same path. Startup emits no progress for interrupted recordings.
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
  change to find the newest result, which needed a baseline read, a queue
  of reads and a count of them, and lost a recording whose first step was
  read by an earlier recording's event; a file or a third event for the
  failure with no recording; a `gone` flag on each change so the pill could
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
  while recording changes the next recording. Each job carries the
  captured settings through the queue.
- **Stop keeps what reached disk.** Even a partial recording can be
  transcribed when the device stops unexpectedly. Cancel removes the
  audio without enqueuing work. If deletion fails, History shows the
  remaining file for manual review.
- **One worker handles one request at a time.** This preserves request
  order, including a short recording that follows a long one. Server
  requests have a timeout. Local inference runs to completion.
- **One test follows a recording from the press to the paste through the
  real pieces.** In `outside.rs` it sends `toggle` twice over
  the socket, to the microphone (`Engine`), the worker (`worker::run`) and
  the folder as the app runs them, and checks the saved result and when Escape is
  held. Only the two `Hands` are stood in for:
  the hardware and the clock, and the network, clipboard and keyboard. It
  runs again for settings that cannot be read, and for a recording made
  while the one before is still transcribed. Refused: testing the
  microphone only up to the queue and the worker only from a hand-made
  job, which both pass while the handover between them is wrong.
- **Automatic paste checks the destination twice.** On macOS, Whispering
  remembers the foreground app instance when it accepts Stop. On Windows
  it remembers the foreground window and its process. Only the recording
  holds that information, in memory. If the destination is missing or
  different at delivery, the text is copied for manual paste. If another
  automatic dictation stopped or the clipboard changed during processing,
  Whispering leaves it alone and keeps the words in History or recovery.
  A tab, field or cursor can change within the same app. Focus or clipboard
  contents can also change after the final check. “Paste sent” only means
  the keyboard events were sent. Whispering never refocuses an app or retries
  a paste. Other platforms keep the existing Whispering window focus check.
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
- **Rust logs failures to stderr and `whispering.log` in the app's data
  directory.** These include socket errors, failed deletions and database
  write failures. `logs.rs` writes each as one line with its time, level and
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
  server can report a missing key during transcription, and reading the
  Keychain each time the window comes to the front can make the system
  prompt.
- **Whether Whispering opens at login is the system's to remember.** The
  switch asks the system and changes it there; nothing in `settings.json`
  repeats it, so the two cannot disagree.
- **Cancel is global only while listening.** In **Settings → Shortcuts**,
  click either shortcut and press new keys. Choose **Reset** for its
  default, **Clear** or Backspace to turn it off, or Escape to leave it
  unchanged. `shortcut.cancel` defaults to `Escape`; an empty string disables
  it. Stopping, cancelling or losing the microphone releases the keys.
  Start and stop cannot use bare Escape or the same keys as Cancel.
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
  the keys still record, and that recording's result says the settings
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
  shortcut records as it always does: the pill shows it, and Cancel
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
  delivers the result and saves the outcome to SQLite. The desktop page
  leaves transcription and dictionary replacements to Rust.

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
  and edit it one line at a time.** The prompt editor
  (`settings/CleanupPrompt.svelte`) has a checkbox for each thing cleanup does and a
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
- **A saved cleanup model can be off.** `cleanup.provider` is separate from
  `cleanup.model`, so a slow day does not mean retyping the model. Refused: cleanup on whenever a model is saved, and a second
  shortcut for a raw transcript; "Copy original" after the fact covers that.
- **The person gets the text without cleanup rather than a wrong rewrite.**
  Cleanup is skipped for fewer than four words, after its timeout, and when
  its answer is empty, padded, chatty, or repeats a line the app added to its
  instructions. Refused: waiting on a slow model, which stands between the person
  and their clipboard.
- **Keep the words separate from delivery status.** Search uses
  `transcript`, even when a clipboard failure left the words in History.
  When the worker produces replacement text, it also replaces or clears
  `original_transcript` so an earlier attempt's original cannot appear
  alongside a new transcript.
- **The dictionary is `dictionary.txt`, one entry per line.** The extension
  says what the parser reads. As `.md`, a bullet or a heading would invite
  `- Epicenter` and `# Names`, which become hints spelled with the marker,
  and a Markdown view runs the lines together. Prose for a model is
  `cleanup.md`. Refused: `dictionary.md` with list and heading syntax
  stripped, a second syntax to keep.
- **The dictionary and the prompt are plain text files with one editor.**
  `TextFileEditor.svelte` edits either, by the name it has in the folder
  (`TextFile` in `files.rs`); a missing file falls back to an empty
  dictionary or the shared or built-in prompt. Saving text equal to the
  fallback removes the local override. Both files are edited in Settings.
  The cleanup controls replace only the editor’s draft.
  Refused: a module and form per file.
- **Rust owns desktop library writes.** The desktop page reads, saves
  and deletes the dictionary and prompt by name through `text_file_read`,
  `text_file_write` and `text_file_delete`. Both use `files::replace`,
  as settings do. `recordings_size` counts files directly in `recordings/`
  plus the database and its journal, WAL and shared memory files.
  `recording_reveal` rejects active and unsaved IDs. It selects the audio
  first, then the shared database if a row exists. The file
  system plugin is not installed. Refused: the page writing files through
  that plugin beside Rust, a second writer of one folder, which needed
  five permissions, a scope set at startup, and a path check written once
  in TypeScript and again in Rust.

### Screens

- **A main-window screen reads dictation and changes a recording through
  one `DictationView` from context.** History queues a desktop selection
  in one `recordings_transcribe` call. Rust uses the settings of that click,
  queues the IDs in display order and reports each refusal. The browser
  still asks before each upload. Rust refuses to delete a recording while
  it is being transcribed. The view's `microphone()` is the microphone as
  Rust last said it is, with its level and whether it hears only silence
  while it listens; the shortcuts never pass through the page.
- **A window acts on what it shows.** Start is safe to repeat. Stop and
  Cancel name the recording on screen. Rust checks its ID in the same
  queue that handles shortcut and CLI presses, so a late click cannot
  affect the next recording. Only the CLI and shortcut can toggle.
  The shared `Palette` lists pages and available commands. Type `>` for
  commands alone. Rust owns the recording shortcut. Copy latest asks the
  current library when pressed, not when the palette opens. It picks the
  newest ID across audio and saved rows before reading that one outcome.
  A newer unsaved result or retry still blocks copying. Subscribing to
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
  from `recordings_list`. The worker emits `recordings-changed`
  so screens can fetch the list again. History combines bursts of transcription
  starts; the pill still receives every step. An unsaved
  event immediately removes the old row for that ID while the new
  snapshot loads. A row with
  no text leads with the result's words and icon. Saved results survive a
  restart in SQLite. Audio without an outcome says "No transcript".
  "Copy original" is available when an original is stored. The pill shows the
  newest recording's last step. A failure with no recording shows on the pill
  and in a banner until dismissed or the next press. That failure carries
  a name, the cause's message and any microphone ending. A press that
  found no microphone at all links to the microphone's settings. A clean
  delivery leaves the pill in under a second. A deliberate fallback shows
  a check and the next action for four seconds. Warnings last six seconds.
  A failed step stays until clicked or the next press. The pill is at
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
  deletes what reached the disk, so audio can survive a failed save.
  Server and system errors can run longer. The banner cuts the message
  to its one line, whole on hover, and Home's row and an opened recording
  in History wrap it.
  Refused: joining every reason into a paragraph, which made a three-line
  banner that read choppily.
- **Whispering's words are the microphone, the press and the recording**
  (2026-12-07). The microphone is what is happening now: idle, opening,
  listening or closing. A press is what starts and stops it, and may come
  to nothing. A recording includes the audio and any saved result, even
  while processing is under way. Refused: "take", a third word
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
- **Home, History and Settings are the three destinations.** Home starts a
  recording and shows the latest result. History finds earlier recordings.
  Settings groups the transcription, cleanup and sharing choices under
  Dictation. The dictionary remains available even with cleanup off.
- **Every settings section has an anchor.** The palette, recovery actions
  and section links share `settings-sections.ts`. Narrow windows use a
  section picker. The model list loads before navigation. Opening a direct
  link on launch waits for the settings to mount. Only a visible Storage
  summary requests the recording count and disk usage. It counts History IDs without reading transcripts.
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
  Under the recorder, the configuration links open Dictation, Output or
  the Epicenter account when Intelligence needs a connection.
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
- **Cleanup is optional and independent of transcription.** In Dictation
  you can turn it off, choose a custom chat server or use Intelligence.
  A custom cleanup server can have its own address and key. Selecting an
  Epicenter option never grants access by itself.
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
- **Practice is optional.** When local transcription is selected and no
  saved words, unsaved words or interrupted audio exist, the main window offers the introduction
  at launch. Skip goes to Home, where the introduction can be replayed.
  A person who deleted their recordings can skip too. There is no completion
  flag. Get started downloads the chosen model after showing its size.
  While it downloads, the microphone page explains the prompt. Continue
  asks for access without recording. On return from System Settings,
  Whispering checks permissions again. Start recording begins
  a real dictation with a private reply like `whispering dictate`. Practice
  can show partial words for review, while a script still receives an error.
  Only Copy puts the edited words on the clipboard. The original recording
  follows normal History and recovery rules. Automatic paste is optional
  for future dictations. Only Use in Settings changes the chosen model.
- **Shortcut practice uses the registered global shortcut.** While its page
  is visible and in front, the next shortcut that starts a recording gets
  a private reply. A fresh token connects only this attempt to its words.
  The result proves transcription. It does not test insertion in another
  app. Leaving the page clears the request. While another app has focus,
  the shortcut starts normal dictation. A press during recording still
  goes to the recorder, so the shortcut can always stop a take.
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

- **`queries.ts` is the desktop query cache, and every write refreshes every query.**
  Only screens that use the recording list subscribe to it. That keeps
  dictionary edits from rereading History in Settings.
  Refused: a list of queries to refresh on each mutation, which goes stale as
  screens are added.
- **`app` in `queries.ts` keys each read and write once, and a screen says
  which it is where it uses one.** `query(app.settings.read)` watches and
  `saveSettings(change)` runs `mutation(app.settings.update)` and reports
  errors. It returns whether the write succeeded so the caller can decide
  whether to continue with retention or a refresh. A plain call
  such as `app.settings.update(change)` skips the client, so the refresh
  above never runs. Refused: a `...Queries` and a `...Mutations` object for
  each resource, which declared read or write where the commands were
  listed and gave every resource two names.
