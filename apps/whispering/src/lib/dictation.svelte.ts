/**
 * The microphone, as Rust says it is. Rust holds it (`microphone.rs`): it
 * opens on a press, records, and hands each recording to the worker
 * (`worker.rs`), which transcribes, cleans up, delivers and writes the
 * note. This module only repeats the last `microphone` event and sends
 * presses back. Screens read it through `DictationView`
 * (`dictation-view.ts`), never this module's internals.
 *
 * What became of a recording is its note, which a screen reads through the
 * recordings query. This module holds no recording's state: only which
 * press was the latest, for the pill, as its recording's id or the failure
 * of one that left no note to say it. Rust says each once
 * (`microphone-outcome`), so a reload says none again.
 *
 * A call answers a Result, and tells a person nothing.
 */
import { listen } from '@tauri-apps/api/event';
import { defineErrors, extractErrorMessage } from 'wellcrafted/error';
import type { Latest } from './dictation-view';
import {
	commands,
	MICROPHONE,
	MICROPHONE_OUTCOME,
	MICROPHONE_SOUND,
	type Microphone,
	type PressOutcome_Serialize as PressOutcome,
	type Sound,
} from './platform/bindings.gen.ts';
import { sounds } from './sounds';

export const DictationError = defineErrors({
	/** The worker refused to transcribe a saved recording again. */
	RecordingNotTranscribed: ({ cause }: { cause: unknown }) => ({
		message: extractErrorMessage(cause),
	}),
});

function createDictation() {
	let mic = $state.raw<Microphone>({ kind: 'idle' });
	/** The latest press: the recording it made, or the failure of one that made none. */
	let latest = $state.raw<Latest>();

	/** The ids `transcribe` was asked for and has not heard back about. */
	const transcribing = new Set<string>();

	/** Take the microphone as Rust says it is now. */
	function hear(next: Microphone) {
		mic = next;
		// A press that made no recording is said until the next press, which
		// is this one. A recording keeps its own result.
		if (next.kind === 'opening' && latest?.id === undefined) latest = undefined;
	}

	// Listen first, then read once: an event that arrives meanwhile is newer
	// than what the read answers.
	let heard = false;
	void listen<Microphone>(MICROPHONE, ({ payload }) => {
		heard = true;
		hear(payload);
	})
		.then(() => commands.microphoneRead())
		.then((now) => {
			if (!heard) hear(now);
		});
	void listen<PressOutcome>(MICROPHONE_OUTCOME, ({ payload }) => {
		latest =
			payload.kind === 'recorded'
				? { id: payload.id }
				: { failure: payload.failure };
	});
	// Rust says when a sound is due; this page has the audio output.
	void listen<Sound>(MICROPHONE_SOUND, ({ payload }) => sounds[payload]());

	/**
	 * Transcribe the saved recording `id` again, through the worker. The
	 * list says it is busy, and its note says what it came to. A try that
	 * makes no new text for a recording that had some leaves the note as it
	 * was, so what it came to is kept here, for the pill alone. A refusal
	 * (it is already being transcribed, or has no audio) is the latest
	 * failure, shown as any other. A second press before the first
	 * answered does nothing, so its refusal never covers the first's result.
	 */
	async function transcribe(id: string) {
		if (transcribing.has(id)) return;
		transcribing.add(id);
		latest = { id };
		const { data, error } = await commands.recordingTranscribe(id);
		transcribing.delete(id);
		if (error !== null) {
			if (latest?.id === id)
				latest = {
					failure: DictationError.RecordingNotTranscribed({ cause: error })
						.error,
				};
			return;
		}
		if (data && latest?.id === id) latest = { id, tried: data };
	}

	return {
		/** The microphone now. */
		take: () => mic,
		/** The latest press: the recording it made, or why it made none. */
		latest: () => latest,

		/**
		 * Start a recording, or stop the one under way. Answers once the
		 * microphone is open, or with the id of the recording handed to the
		 * worker. A press while it opens or closes changes nothing, and
		 * answers what that came to.
		 */
		toggle: commands.microphoneToggle,

		/** Stop the recording under way and delete what it recorded, or give up on one that is opening. */
		cancel: commands.microphoneCancel,

		/** Clear the failure of a press that made no recording. */
		dismiss() {
			if (latest?.id === undefined) latest = undefined;
		},

		/** Transcribe the saved recording `id` again, through the worker. */
		transcribe: (id: string) => void transcribe(id),

		/** The text of the audio file at an absolute `path`; saves, copies and pastes nothing. */
		textOf: commands.transcribeFile,
	};
}

export const dictation = createDictation();
