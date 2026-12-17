# tauri-plugin-epicenter-recorder

Whispering's desktop microphone. It lists the inputs and reads one's level
for a page, and records for the host: a page in the shell opens no
microphone of its own, and records nothing.
A recording is written a second at a time, from the first second:
`record` creates `working/<id>.recording.webm` in Whispering's folder and encodes
the microphone into it as Opus as it captures, a second at a time, and
`finish` finishes it there. The plugin never deletes a recording's audio. A
quit finishes it. A crash keeps the audio up to the cut. A
recording adds no Close or Quit warning.

A microphone is opened at the rate it already runs at, never another: on
macOS a stream at another rate changes the device's rate for every app using
it, and leaves it changed. The writer converts to 16 kHz.

A page reaches the inputs and the meter through `@epicenter/recorder`. The
host records with two plain Rust functions, `record` and `finish`, and no
commands: the recording is no window's, so no page can stop it and no page's
reload or closing finishes it. Whispering records this way
(`microphone.rs`).

## Layout

| Path | What it is |
| --- | --- |
| `src/recorder.rs` | The CPAL pipeline: a non-blocking audio callback, a bounded queue, and a writer thread that converts to 16 kHz, encodes and writes as it captures. One recording at a time, the host's. |
| `src/rate.rs` | The conversion from the microphone's rate to the recording's 16 kHz, on the writer thread. |
| `src/opus.rs` | The encoder: 20 ms at a time, to Opus at 24 kbps, as the recording arrives. |
| `src/webm.rs` | The WebM it is written in, a whole second at a time (`LiveWebm`), and how it is finished at Stop. |
| `src/meter.rs` | A microphone opened for its level only, closed by its page or with it, or on its own when its stream dies or its page stops hearing it. |
| `src/permission.rs` | Microphone access through AVFoundation, asked before any microphone opens. |
| `src/commands.rs` | `inputs`, `open_meter` and `close_meter`, and the path checks and directory creation for a new recording. |
| `src/lib.rs` | The plugin, and the host's `record` and `finish`. |
| `src/ended.rs`, `src/error.rs` | Why a capture ended on its own, and the refusals a page switches on by `name`. |
| `../recorder/src/native/bindings.gen.ts` | TypeScript commands and types, generated from the plugin into `@epicenter/recorder`. Do not edit. |

## Installing it in a shell

```rust
tauri::Builder::default()
    .plugin(tauri_plugin_epicenter_recorder::init())
```

Give the window that lists microphones or shows a meter
`epicenter-recorder:default`. It needs no event permission: levels arrive on
the channel the page passes to `open_meter`.

## Commands, for a page

A page names a microphone by the id `inputs` answers, cpal's `DeviceId` as
text (`coreaudio:<device UID>` on macOS), which stays the same across
launches and reconnections.

| Command | What it does |
| --- | --- |
| `inputs()` | Lists the input devices connected now as `{ id, name, isDefault }`. Opens nothing, so it needs no microphone permission. |
| `open_meter(device, levels)` | Opens the microphone with id `device`, or the system default, and sends its level on `levels` until `close_meter(id)`, or until the window's page reloads or the window is destroyed. Nothing is recorded. Answers the meter's `id`. |
| `close_meter(id)` | Closes a meter. Only the window that opened it may close it. |

## Recording, for the host

| Function | What it does |
| --- | --- |
| `record(app, folder, id, device, signals, preview)` | Records `working/<id>.recording.webm` in `folder`, the host's own, from the microphone with id `device` when it is connected, else the system default, and calls `signals` with its level while it captures. It makes `working/` when it first records there. It blocks while a person not yet asked answers the system's microphone prompt, so it is called off the main thread. |
| `allow(app)` | Asks macOS for microphone access, as `record` does, and blocks while a person not yet asked answers the prompt. A host that limits how long a device may take to open calls it first, so the limit never counts the time a person spends reading the prompt. |
| `access_denied()` | Whether macOS has refused the microphone, read without asking. False for a person not yet asked, and always false off macOS. |
| `finish(app)` | Finishes the recording at its path and answers `{ id, duration_ms, ended_reason }`. The reason travels with the file because Stop can return before the host receives the end signal. It takes the same few milliseconds for a recording of any length. When what was captured cannot be finished, it says so, and what reached the disk stays at its path as it is. |

Pass `None` for `preview` or a bounded `SyncSender<Vec<i16>>`. After
each successful write, the writer offers the same mono 16 kHz samples
to the channel without waiting. A full channel ends the preview for this
recording. The file remains complete. The stream excludes final padding
and can omit the converter tail, so use the file for final transcription.

The id is one plain name (`A-Z a-z 0-9 - _`). `record` refuses before it
opens anything:

- `Refused`: the id is invalid, `working/` is a symbolic link, or the
  audio path is already occupied.
- `PermissionDenied`: macOS does not allow Epicenter the microphone.
- `NoInputDevice`: no microphone is connected. A `device` that is not
  connected is no refusal: the system default is opened in its place, for
  a recording and for `open_meter` alike.
- `Busy`: another recording holds the host's one recorder, or is still
  opening its microphone ("The microphone is still not answering").

A device may never answer, and `record` then never returns. It waits off
the recorder's lock, so a later `record` or `open_meter` is refused at
once, and `finish`, a page leaving and the app's exit do not wait for it.

`signals` hears `Ended { reason }` once if the capture ends on its own: the
microphone went away, permission was withdrawn, the stream failed, or the
file could not be written. What was captured stays the host's to `finish`.

## The recording's file

While it records, the recording is `working/<id>.recording.webm` in the
folder, growing a second at a time. It is created with `create_new`, so
nothing already there is written through. Whispering renames it once it is
finished, which hands it to its worker; until then it is in no list.

It is Opus in WebM from the first sample, as Safari and Chromium play it to
the exact length:

- Opus, mono, 24 kbps variable rate, tuned for voice, in 20 ms packets, from
  16 kHz: about 10.5 MB an hour of speech. libopus is the copy
  `audiopus_sys` bundles, built from source for every build (`OPUS_NO_PKG`
  in the repository's `.cargo/config.toml`), never a system or Homebrew
  copy. Encoding as it records costs about half a second of one core a
  minute of audio.
- WebM (`src/webm.rs`): the encoder's lookahead as the `OpusHead` pre-skip
  and as CodecDelay, 80 ms of SeekPreRoll, Clusters of one second. Each
  Cluster is held in memory until it is whole and then written in one
  write, with its size, so the file is always whole seconds. The Segment's
  size, the Duration, and the Cues' place are left unstated (a Void holds
  each place) until the recording is finished.

`finish` finishes the file in place: the last second from memory, its last
packet's padding trimmed (DiscardPadding), then the Cues, the Duration, and
last the Segment's size, each flushed to the disk first, so a file whose
Segment states its size is finished. It takes the same few milliseconds for
a recording of any length.

A write the disk refuses (it is full, or its volume went) ends the capture
with `storageFailed`, and the second it was writing is cut back off the
file; `finish` then finishes what reached it. If even that cannot be
written, `finish` says so and the file stays as it is.

The recording is finished, never deleted, when:

- the app exits;
- `finish` is called after the capture ended on its own.

A process that ends before any of those leaves the file with every whole
second but the one held in memory, perhaps a torn second at its end, and no
Duration or Cues: a crash loses at most about a second. Nothing repairs it.
Whispering lists it as an untitled recording, and the transcription decoder
reads its whole seconds and stops at the torn one.

## Tests

```sh
cargo test                       # the pipeline over a stand-in worker, the encoder and its file, a kill and cuts at every byte, a full disk, and the commands on the mock runtime
RECORDER_WRITE_BINDINGS=1 cargo test bindings   # rewrite the committed TypeScript bindings
cargo test -- --ignored physical # opens the physical default microphone for a second
cargo test --release -- --ignored an_hour --nocapture   # records an hour and prints its size and how long Stop took (RECORDER_MEASURE_WAV=<16 kHz WAV> for real speech)
```

The encoder's tests decode what they wrote with the
transcription plugin's decoder, which a recording is transcribed with: every
sample a file says it plays comes back, in place. The kill test records in a
child process and kills it with SIGKILL. No test but the ignored physical one opens a microphone: every refusal the commands
make happens before a stream is built, and a meter's lifecycle is driven with
a stand-in worker.

Microphone access is the plugin's own (`src/permission.rs`): `open_meter` and
`record` ask macOS before they resolve a device, for every caller. A person not
yet asked sees the system prompt; a denial is `PermissionDenied` and nothing
opens. `inputs` asks for nothing.

If the page leaves while permission is pending, granting it does not open a
meter for that page: opening rechecks which page asked after permission,
before resolving a device.
