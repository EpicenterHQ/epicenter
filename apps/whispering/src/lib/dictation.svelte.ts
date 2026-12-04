/**
 * The microphone: whether a take is starting, recording or stopping, and
 * which take was the latest. Screens read it through `DictationView`
 * (`dictation-view.ts`), never this module's internals.
 *
 * Everything after the microphone is Rust's (`worker.rs`). A take that
 * stops is handed over by its id (`recordingFinish`), and the worker
 * transcribes, cleans up, delivers and writes the note, one recording at a
 * time. What became of a recording is its note, which a screen reads
 * through the recordings query; `recordings-changed` refreshes it. This
 * module holds no recording's state: only the latest take's id, and the
 * failure of a take that made no recording, which no note can say.
 *
 * A call answers a Result, and tells a person nothing.
 */
import { timeId } from '@epicenter/core/time';
import { defineErrors, extractErrorMessage } from 'wellcrafted/error';
import { runQuery } from 'wellcrafted/query';
import { Ok, type Result } from 'wellcrafted/result';
import type {
	DictationFailure,
	Fix,
	Latest,
	Take,
	Toggled,
	Trigger,
} from './dictation-view';
import { commands } from './platform/bindings.gen.ts';
import { media } from './platform/media.ts';
import type { EndedProblem } from './platform/notes.ts';
import {
	type EndedReason,
	HEARD,
	type RecorderError,
	recorder,
	type StoppedRecording,
} from './platform/recorder.ts';
import { DEFAULTS } from './platform/settings.ts';
import { queryClient, settingsQueries } from './queries';
import { sounds } from './sounds';
import type { Unrecorded } from './take-result';

/** A hold-to-talk press shorter than this is not a take. */
const TAP_MS = 300;

/** How long a take may send only silence before the screens point it out. */
const QUIET_MS = 3000;

const MICROPHONE_SETTINGS: Fix = {
	label: 'Open settings',
	href: '/settings/microphone',
};

/**
 * Where to fix a microphone that would not open. A chosen microphone that
 * is unplugged is refused, never swapped for another, so point to where
 * another can be chosen.
 */
const microphoneFix = (cause: RecorderError) =>
	cause.name === 'NoInputDevice' || cause.name === 'InputUnavailable'
		? MICROPHONE_SETTINGS
		: undefined;

/**
 * Each dictation error names the step that failed and carries facts: the
 * cause's own message, and where to fix it. The words a person reads are
 * `take-result.ts`'s.
 */
export const DictationError = defineErrors({
	/** The microphone did not open for a take. */
	RecordingNotStarted: ({ cause }: { cause: RecorderError }) => ({
		message: extractErrorMessage(cause),
		fix: microphoneFix(cause),
	}),
	/** The recorder did not hand back a take that was stopping to be kept. */
	RecordingNotFinished: ({ cause }: { cause: RecorderError }) => ({
		message: extractErrorMessage(cause),
	}),
	/** The recorder did not stop a take that was being thrown away. */
	RecordingNotStopped: ({ cause }: { cause: RecorderError }) => ({
		message: extractErrorMessage(cause),
	}),
	/** A finished take could not be handed to the worker: its note could not be written. */
	RecordingNotSaved: ({ cause }: { cause: unknown }) => ({
		message: extractErrorMessage(cause),
	}),
	/** The worker refused to transcribe a saved recording again. */
	RecordingNotTranscribed: ({ cause }: { cause: unknown }) => ({
		message: extractErrorMessage(cause),
	}),
	/** A cancelled take could not be deleted. */
	RecordingNotDeleted: ({ cause }: { cause: unknown }) => ({
		message: extractErrorMessage(cause),
	}),
});
/** A dictation call's answer. */
type Answer<T> = Promise<Result<T, DictationFailure>>;

/** The settings, from the cache once they are read; the defaults when they cannot be read. */
async function currentSettings() {
	const { data } = await runQuery(queryClient, settingsQueries.read());
	return data ?? DEFAULTS;
}

/** The problem a recording carries for each reason the microphone ends one on its own. */
const ENDED: Record<EndedReason, EndedProblem> = {
	deviceDisconnected: 'MicrophoneDisconnected',
	permissionRevoked: 'MicrophoneAccessOff',
	streamFailed: 'MicrophoneStopped',
	storageFailed: 'DiskFull',
};

function createDictation() {
	let mic = $state.raw<Take>({ kind: 'idle' });
	/** The latest take: the recording it made, or the failure of one that made none. */
	let latest = $state.raw<Latest>();
	/** The microphone's latest level while recording, from 0 to 1. */
	let level = $state(0);
	/** Whether this take has sent only silence for `QUIET_MS`. */
	let silent = $state(false);
	/** Whether the hold-to-talk keys are down now. */
	let holding = false;
	/** What media pause paused, to play again after the take. */
	let pausedMedia: string[] = [];

	/** The ids `transcribe` was asked for and has not heard back about. */
	const transcribing = new Set<string>();

	/**
	 * Make a failure that left no recording the latest take, and answer it
	 * to the caller.
	 */
	function fail<F extends { error: Unrecorded }>(
		failure: F,
		ended?: EndedProblem,
	) {
		// When the microphone ended the take, the screen may say only that
		// (`showOutcome`); the step's own message is here.
		if (ended)
			console.warn(
				`${failure.error.name} after ${ended}: ${failure.error.message}`,
			);
		latest = { failure: failure.error, ended };
		return failure;
	}

	/** Pause music and video for a take, when the settings ask. */
	async function pauseMedia() {
		if ((await currentSettings())['output.pauseMedia'])
			pausedMedia = await media.pause();
	}

	/** Play again what `pauseMedia` paused. */
	function resumeMedia() {
		const paused = pausedMedia;
		pausedMedia = [];
		if (paused.length > 0) void media.resume(paused);
	}

	/** Play the start or the stop sound, when the settings ask. */
	async function sound(which: 'start' | 'stop') {
		if ((await currentSettings())['output.sounds']) sounds[which]();
	}

	/** Free the microphone once the recorder stops. */
	function close({ playSound = true } = {}) {
		mic = { kind: 'idle' };
		resumeMedia();
		if (playSound) void sound('stop');
	}

	/** Open the microphone for a take; answers once it records, or why it does not. */
	async function start(trigger: Trigger): Answer<Toggled> {
		mic = { kind: 'starting' };
		// A take that made no recording is said until the next take, which is
		// this one. A recording keeps its own result; the pill steps aside.
		if (latest?.id === undefined) latest = undefined;
		let heardAt = Date.now();
		level = 0;
		silent = false;
		const { microphone } = await currentSettings();
		await pauseMedia();
		const { error } = await recorder.start(timeId(), {
			device: microphone ?? null,
			onEnded: (reason) => void stop(ENDED[reason]),
			onLevel: (next) => {
				level = next;
				const now = Date.now();
				if (next > HEARD) heardAt = now;
				silent = now - heardAt > QUIET_MS;
			},
		});
		if (error) {
			close({ playSound: false });
			return fail(DictationError.RecordingNotStarted({ cause: error }));
		}
		// Timed from here, when the microphone is open: the clock, and a hold's
		// length, count what could be recorded.
		heardAt = Date.now();
		mic = { kind: 'recording', startedAt: heardAt, trigger };
		// Let go while the microphone was opening: nothing was said into it.
		if (trigger === 'hold' && !holding) {
			const { error } = await cancel();
			if (error) return { data: null, error };
			return Ok({ recording: false });
		}
		void sound('start');
		return Ok({ recording: true });
	}

	/**
	 * Stop the take under way and hand it to the worker; answers once it is
	 * handed over. `ended` is why the microphone ended it, when no one asked
	 * it to stop.
	 */
	async function stop(ended?: EndedProblem): Answer<Toggled> {
		if (mic.kind !== 'recording') return Ok({ recording: false });
		mic = { kind: 'stopping' };
		const { data, error } = await recorder.stop();
		close();
		// What reached the disk stays there as audio with no note, so the list
		// is read again to show it.
		if (error) void queryClient.invalidateQueries();
		if (error)
			return fail(DictationError.RecordingNotFinished({ cause: error }), ended);
		return handOver(data, ended);
	}

	/**
	 * Hand the finished take to the worker, which writes its note
	 * `transcribing` before this answers and finishes it in turn.
	 */
	async function handOver(
		{ id, durationMs }: StoppedRecording,
		ended?: EndedProblem,
	): Answer<{ recording: false; id: string }> {
		const handed = await commands.recordingFinish(
			id,
			durationMs,
			ended ?? null,
		);
		if (handed.error !== null)
			return fail(
				DictationError.RecordingNotSaved({ cause: handed.error }),
				ended,
			);
		latest = { id };
		return Ok({ recording: false, id });
	}

	/**
	 * Transcribe the saved recording `id` again, through the worker. The
	 * list says it is busy, and its note says what it came to. A try that
	 * makes no new text for a recording that had some leaves the note as it
	 * was, so what it came to is kept here, for the pill alone. A refusal
	 * (it is already being transcribed, or has no audio) is the latest
	 * take's failure, shown as any other. A second press before the first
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
				fail(DictationError.RecordingNotTranscribed({ cause: error }));
			return;
		}
		if (data && latest?.id === id) latest = { id, tried: data };
	}

	/** Stop the take under way and delete what it recorded. */
	async function cancel(): Answer<{ cancelled: boolean }> {
		if (mic.kind !== 'recording') return Ok({ cancelled: false });
		mic = { kind: 'stopping' };
		const { data, error } = await recorder.stop();
		close({ playSound: false });
		if (error)
			return fail(DictationError.RecordingNotStopped({ cause: error }));
		const removed = await commands.recordingDelete(data.id);
		if (removed.error !== null)
			return fail(DictationError.RecordingNotDeleted({ cause: removed.error }));
		return Ok({ cancelled: true });
	}

	/**
	 * Start a take, or stop the one under way. Answers once the take state
	 * changed: recording when the microphone opened, or not recording with
	 * the id of the take handed over. While a take is starting or stopping,
	 * it answers where that change is headed.
	 */
	async function toggle(): Answer<Toggled> {
		if (mic.kind === 'idle') return start('toggle');
		if (mic.kind === 'recording') return stop();
		return Ok({ recording: mic.kind === 'starting' });
	}

	/**
	 * The hold-to-talk keys went down, or came up. Down starts a take
	 * and up finishes it; one let go within `TAP_MS` was a slip of the
	 * hand, and is thrown away. Answers nothing when it changes nothing.
	 */
	function hold(down: boolean): Answer<unknown> | undefined {
		holding = down;
		if (down) {
			if (mic.kind === 'idle') return start('hold');
			return;
		}
		if (mic.kind !== 'recording' || mic.trigger !== 'hold') return;
		return Date.now() - mic.startedAt < TAP_MS ? cancel() : stop();
	}

	return {
		take: () => mic,
		level: () => level,
		silent: () => silent,
		/** The latest take: the recording it made, or why it made none. */
		latest: () => latest,

		toggle,

		hold,

		cancel,

		/** Clear the failure of a take that made no recording. */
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
