# Native transcription

`tauri-plugin-epicenter-transcription` gives a standalone desktop app local
transcription: a curated model catalog, downloads into the shared Hugging Face
cache, audio decoding, and a resident inference cache over
transcribe.cpp. Whispering installs it. The recorder plugin's
tests use its decoder (`audio::decode_to_pcm16k_mono`).

The page gets four commands, all model administration. Transcription has no
command: the app's own Rust reads the audio and calls the model cache.

`guest-js/bindings.gen.ts` holds the generated TypeScript for those commands.
The `@epicenter/transcription` package exports that file and nothing else.

## Installing

Install the plugin, and run the built app through this crate's `run`:

```rust
let app = tauri::Builder::default()
    .plugin(tauri_plugin_epicenter_transcription::init())
    .build(tauri::generate_context!())?;
tauri_plugin_epicenter_transcription::run(app, |_handle, _event| {});
```

The model cache is created on first use, with its idle watcher; installing
the plugin downloads and loads nothing.

`run(app, callback)` matters on macOS. After plugin exit hooks, the app's
callback, and Tauri cleanup have run, it exits without running C++ static
finalizers, which can otherwise race a resident Metal model or a running
inference. Quit does not wait for inference. `request_restart` keeps Tauri's
replacement-executable lookup and arguments; calling `process::restart`
directly bypasses this path. Other platforms run the ordinary event loop.

## Model files

The plugin keeps no settings. The app names its model on every transcription
and keeps that choice in its own settings.

The plugin resolves model files in the Hugging Face cache
(`~/.cache/huggingface/hub`, or under `HF_HOME`). Tools that read the same
cache can reuse a download. Removing a model unloads it and removes the
cache entries that point to its bytes. Other tools relying on those paths
will need to download it again. A separate hard link or copy survives.
The plugin keeps files with the same name and different contents.
Removing a model during its download returns `Busy`.
`reveal_model` shows a model's folder.

## Transcribing

Whispering's worker reads the recording and dictionary. It passes the audio
and individual vocabulary terms to `transcribe_local` in `src-tauri/src/local.rs`.
The page never carries audio. Whisper, Parakeet TDT and both Unified models
accept terms through `Feature::Vocabulary`. The worker handles exact replacements.

```rust
let cache = tauri_plugin_epicenter_transcription::model_cache(&app)?;
let outcome = cache.transcribe_bytes(model_id, &audio, hints)?;
```

`transcribe_bytes` blocks, so call it from `spawn_blocking`. It decodes the
bytes in memory and writes nothing to disk. It checks each call in this
order, and every refusal is a `TranscriptionError`:

| Check | Refusal |
| --- | --- |
| `model_id` is a catalog model installed on this machine | `ModelUnavailable` |
| The bytes decode as audio | `AudioReadError` |

The caller names the model on every call. Audio with no samples answers
`EmptyAudio` without loading a model. Otherwise the answer is `Transcribed`,
naming the model that ran and which hints it applied.

## Live previews

The catalog flag `streaming` lets Settings offer a preview before a model
loads. `ModelCache::preview` also checks the loaded model. It receives
16 kHz mono PCM16 over a bounded channel on a separate thread. The
callback replaces the displayed committed and tentative words together.
Dropping the sender ends the session without finalizing a transcript.

## Decisions

- **Both Unified models preview 560 ms at a time.** They use 5.6 seconds
  of prior audio and 320 ms of lookahead. This shows words earlier than
  the engine defaults. Shorter chunks repeatedly process the same context
  at a higher cost. The final pass still uses the complete recording.
- **Final transcripts and model removal take priority over previews.**
  A live session borrows the resident model exclusively. It skips a busy
  model and yields between feeds when a foreground operation is waiting.
  Otherwise a long dictation could block a previous recording's delivery
  until the microphone closed.

## Memory

A transcription loads its model on first use, replacing any other resident
model, and keeps it resident until five minutes after its last transcription.
Removing a model unloads it first, once a transcription with it
finishes.

A download outlives its waiter: stopping the page's wait does not stop the
transfer. The worker keeps a per-model reservation until it finishes, so another
request for that model is answered `Busy`; another process holding the cache's
blob lock is answered `DownloadingElsewhere`.

## Commands and grants

There is no default grant. Every permission is prefixed
`epicenter-transcription:`; grant each window only what it uses.

| Command | Permission |
| --- | --- |
| `list_models` | `allow-list-models` |
| `download_model` | `allow-download-model` |
| `remove_model` | `allow-remove-model` |
| `reveal_model` | `allow-reveal-model` |

## TypeScript bindings

`@epicenter/transcription/bindings` is `guest-js/bindings.gen.ts`: `commands`
(`listModels`, `downloadModel`, `removeModel`, `revealModel`) and the wire
types `ModelInfo`, `DownloadProgress`, and `CatalogError`. Whispering calls
them from `src/lib/models.tauri.ts`. A command that can refuse
answers `{ data, error }`, where `error` is the `CatalogError`.

## Building an app

A final app keeps a direct `transcribe-cpp` dependency so its build script
receives the `DEP_TRANSCRIBE_CPP_*` metadata. Whispering's build script
(`src-tauri/build.rs`) then bakes the Linux rpath and stages
transcribe-cpp's shared libraries and backend modules into the app's
`transcribe-libs/` for Tauri's bundles. macOS links transcribe-cpp statically.

## Checks

From the repository root:

```sh
cargo test -p tauri-plugin-epicenter-transcription
bun run --cwd apps/whispering/packages/transcription typecheck
```

The Rust tests check the bindings are fresh, drive the commands through
Tauri's mock runtime, and decode the audio fixtures. To regenerate
`guest-js/bindings.gen.ts` after changing a command or wire type, run
`TRANSCRIPTION_WRITE_BINDINGS=1 cargo test -p tauri-plugin-epicenter-transcription bindings`.
The commands are listed twice, in `src/command_names.rs` and in
`specta_builder` in `src/lib.rs`. The build script reads the first list and
rewrites `permissions/`; delete the permission file of a command you remove.
Real inference is an ignored test that needs `EPICENTER_NATIVE_AUDIO` and an
already cached model. It never downloads weights. From the repository root,
run the command for your model with several seconds of speech. Use English
for Parakeet Unified. Each test prints the complete recording's transcript
and the live stream's result from the same loaded model.

```sh
EPICENTER_NATIVE_AUDIO=/path/to/sample.webm cargo test -p tauri-plugin-epicenter-transcription parakeet_unified -- --ignored --nocapture
EPICENTER_NATIVE_AUDIO=/path/to/sample.webm cargo test -p tauri-plugin-epicenter-transcription nemotron_unified -- --ignored --nocapture
```
