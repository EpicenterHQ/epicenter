/**
 * What is happening right now: whether a recording is running, which
 * recordings are being transcribed or cleaned up, and what became of the
 * latest take. This is the one place the record, stop, save, transcribe,
 * clean up, copy sequence is written. Screens read it through
 * `DictationView` (`dictation-view.ts`), never this module's internals.
 *
 * `textOf` answers the text of an audio file and saves, copies, pastes and
 * reports nothing. It and `transcribe` are two sequences over the same
 * steps (`heard` and `clean`).
 *
 * A call answers a Result, and tells a person nothing. What became of a
 * recording is its `Recording`, the same value its note holds: it is set
 * here (`result(id)`) the moment it is known and written to the note, so a
 * screen never waits on the file and the result outlives the app. A take
 * that made no recording has only its failure, in `outcome()`.
 * `showResult` (`take-result.ts`) words both for the pill and the main
 * window.
 */
import { timeId } from '@epicenter/core/time';
import { SvelteMap } from 'svelte/reactivity';
import { defineErrors, extractErrorMessage } from 'wellcrafted/error';
import { runMutation, runQuery } from 'wellcrafted/query';
import { Err, Ok, type Result } from 'wellcrafted/result';
import {
	cleanupInstructions,
	cleanupTimeoutMs,
	DEFAULT_PROMPT,
	type Dictionary,
	hintPrompt,
	parseDictionary,
	rejectCleaned,
	replaceWords,
	shouldClean,
} from './cleanup';
import { type Recording, recordings } from './data/recordings';
import {
	cleanupServer,
	DEFAULTS,
	type Settings,
	type Transcriber,
	transcriber,
} from './data/settings';
import { CLEANUP_PROMPT, DICTIONARY } from './data/text-files';
import type {
	DictationFailure,
	Fix,
	Take,
	TextFailure,
	Toggled,
	Trigger,
} from './dictation-view';
import { copyText } from './platform/clipboard.ts';
import { type LocalError, type LocalFailure, local } from './platform/local.ts';
import { media } from './platform/media.ts';
import type { EndedProblem, Note } from './platform/notes.ts';
import { paste } from './platform/paste.ts';
import {
	type EndedReason,
	HEARD,
	type RecorderError,
	recorder,
	type StoppedRecording,
} from './platform/recorder.ts';
import {
	type AudioSource,
	type ServerError,
	type ServersError,
	servers,
} from './platform/servers.ts';
import {
	queryClient,
	recordingsMutations,
	settingsQueries,
	textFilesQueries,
} from './queries';
import { sounds } from './sounds';
import type { LiveRecording, Outcome, Unrecorded } from './take-result';
import type { Server } from './transcription-server';

/** A hold-to-talk press shorter than this is not a take. */
const TAP_MS = 300;

/**
 * How long a finished take waits for the takes before it to be delivered.
 * Past this it goes out of turn, so one stuck request cannot hold back
 * everything said after it.
 */
const TURN_WAIT_MS = 30_000;

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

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
 * cause's own message, or a plain one when there is no cause, and where to fix it. The
 * words a person reads are `take-result.ts`'s.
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
	/** A finished take could not be added to the recordings. */
	RecordingNotSaved: ({ cause }: { cause: unknown }) => ({
		message: extractErrorMessage(cause),
	}),
	/** A cancelled take could not be deleted. */
	RecordingNotDeleted: ({ cause }: { cause: unknown }) => ({
		message: extractErrorMessage(cause),
	}),
	/** Neither a model on this computer nor a server is set up, for `textOf`. */
	NoTranscriber: () => ({
		message: 'No transcription server is set.',
	}),
	/** The model or the server answered `textOf` an error; the message is its own. */
	NotTranscribed: ({ cause }: { cause: HeardError }) => ({
		message: cause.message,
	}),
});
/** A dictation call's answer. */
type Answer<T> = Promise<Result<T, DictationFailure>>;

/** The settings, from the cache once they are read; the defaults when they cannot be read. */
async function currentSettings() {
	const { data } = await runQuery(queryClient, settingsQueries.read());
	return data ?? DEFAULTS;
}

/** What the model or the server answered instead of text. */
type HeardError = LocalError | LocalFailure | ServerError | ServersError;

/** The problem a recording carries for each reason the microphone ends one on its own. */
const ENDED: Record<EndedReason, EndedProblem> = {
	deviceDisconnected: 'MicrophoneDisconnected',
	permissionRevoked: 'MicrophoneAccessOff',
	streamFailed: 'MicrophoneStopped',
	storageFailed: 'DiskFull',
};

/** The problem behind a transcription error Settings can repair. */
const SETTINGS_PROBLEM: Partial<Record<string, 'NoKey' | 'NoModel'>> = {
	Unauthorized: 'NoKey',
	ModelMissing: 'NoModel',
};

/**
 * The text `chosen` hears in `source`: its own words (`original`), and
 * those words with the dictionary's replacements (`replaced`), empty when
 * no speech was heard. The dictionary's words go as hints, with the
 * language when one is set.
 */
async function heard(
	source: AudioSource,
	chosen: Transcriber,
	settings: Settings,
) {
	const { data } = await runQuery(
		queryClient,
		textFilesQueries.read(DICTIONARY),
	);
	const words = parseDictionary(data ?? '');
	const hints = {
		prompt: hintPrompt(words.hints),
		language: settings['transcription.language'] || undefined,
	};
	const { data: original, error } = await (chosen.kind === 'local'
		? local.transcribe(source, chosen.model, hints)
		: servers.transcribe(source, chosen, hints));
	if (error !== null) return Err(error);
	const replaced = original ? replaceWords(original, words.replacements) : '';
	return Ok({ original, replaced, words });
}

/** The cleanup server to ask about `replaced`; undefined when cleanup is off or the text is not worth it. */
function cleanupFor(settings: Settings, replaced: string) {
	const cleanup = cleanupServer(settings);
	return cleanup && shouldClean(replaced) ? cleanup : undefined;
}

/**
 * `replaced` cleaned up by `server`, with the dictionary's replacements
 * applied again. When cleanup fails or answers something it cannot trust,
 * the text is `replaced` as it was, and `notCleaned` is the cause's message.
 */
async function clean(
	server: Server,
	replaced: string,
	words: Dictionary,
): Promise<{ text: string; notCleaned?: string }> {
	const prompt =
		(await runQuery(queryClient, textFilesQueries.read(CLEANUP_PROMPT))).data ??
		DEFAULT_PROMPT;
	const { data: cleaned, error } = await servers.complete(server, {
		instructions: cleanupInstructions(prompt, words.hints),
		text: replaced,
		timeoutMs: cleanupTimeoutMs(replaced),
	});
	if (error) return { text: replaced, notCleaned: error.message };
	const rejected = rejectCleaned(cleaned, replaced);
	if (rejected) return { text: replaced, notCleaned: rejected };
	return { text: replaceWords(cleaned, words.replacements) };
}

/**
 * The text of the audio file at `path`, an absolute one, from the chosen
 * model or server, with the dictionary and cleanup applied as they are to
 * a take. Empty text means no speech was heard, and text that cleanup
 * could not improve comes back without it. It saves, copies and pastes
 * nothing and sets no outcome, so a caller outside the page can run it on
 * any file and nothing reaches the app in front.
 */
async function textOf(path: string): Promise<Result<string, TextFailure>> {
	const settings = await currentSettings();
	const chosen = transcriber(settings);
	if (!chosen) return DictationError.NoTranscriber();
	const { data, error } = await heard({ kind: 'file', path }, chosen, settings);
	if (error !== null) return DictationError.NotTranscribed({ cause: error });
	const { original, replaced, words } = data;
	if (!original) return Ok('');
	const server = cleanupFor(settings, replaced);
	return Ok(server ? (await clean(server, replaced, words)).text : replaced);
}

function createDictation() {
	let mic = $state.raw<Take>({ kind: 'idle' });
	/**
	 * The latest take: the id of the recording it made, whose result is in
	 * `results`, or the failure of a take that made no recording. An earlier
	 * take that finishes later changes its own result and leaves this alone.
	 */
	let latest = $state.raw<string | Extract<Outcome, { id?: undefined }>>();
	const outcome = $derived.by<Outcome | undefined>(() => {
		if (typeof latest !== 'string') return latest;
		const recording = results.get(latest);
		return recording && { id: latest, recording };
	});
	/**
	 * What became of each recording worked on since the app opened, as its
	 * note holds it, or as no note can say (`Unsaved`). It is apart from `mic`, so the next take can start
	 * while the last one transcribes. Deleting a recording takes it out, and
	 * a transcript that arrives for an id no longer transcribing here is
	 * dropped.
	 */
	const results = new SvelteMap<string, LiveRecording>();
	/** Whether the recording `id` is with the server or the cleanup model now. */
	const busy = (id: string) => {
		const status = results.get(id)?.status;
		return status === 'transcribing' || status === 'cleaning';
	};
	/** Why the recordings older than the settings keep are still here, when they could not be deleted. */
	let oldNotDeleted = $state<string>();
	/** The microphone's latest level while recording, from 0 to 1. */
	let level = $state(0);
	/** Whether this take has sent only silence for `QUIET_MS`. */
	let silent = $state(false);
	/** Whether the hold-to-talk keys are down now. */
	let holding = false;
	/** Resolves when the latest finished take has been delivered. */
	let lastDelivery: Promise<void> = Promise.resolve();
	/** What media pause paused, to play again after the take. */
	let pausedMedia: string[] = [];

	/**
	 * Make a failure that left no recording what became of the latest take,
	 * and answer it to the caller.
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
		// How the last take ended stays until the next take, which is this one.
		// One still being transcribed keeps showing, and its ending will too.
		if (typeof latest !== 'string' || !busy(latest)) latest = undefined;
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
			if (error) return Err(error);
			return Ok({ recording: false });
		}
		void sound('start');
		return Ok({ recording: true });
	}

	/**
	 * Stop the take under way and save it; answers once it is saved.
	 * `ended` is why the microphone ended it, when no one asked it to stop.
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
		return keep(data, ended);
	}

	/**
	 * Save the finished take as a note that says it is transcribing, then
	 * transcribe and deliver it. Answers once it is saved. What becomes of
	 * it after that is its result.
	 *
	 * Takes are transcribed side by side and delivered in the order they
	 * were made: each waits for the one before it, so a long sentence that
	 * takes longer to transcribe still lands before the short one after it.
	 */
	async function keep(
		{ id, durationMs }: StoppedRecording,
		ended?: EndedProblem,
	): Answer<{ recording: false; id: string }> {
		// Taken now, before anything is awaited, so turns follow take order.
		const before = lastDelivery;
		let delivered = () => {};
		lastDelivery = new Promise<void>((done) => {
			delivered = done;
		});
		const recording = { status: 'transcribing', durationMs } as const;
		const saved = await save({ id, recording, text: '' });
		if (saved.error) {
			delivered();
			// Without its note it is no recording to show this on.
			return fail(
				DictationError.RecordingNotSaved({ cause: saved.error }),
				ended,
			);
		}
		// Set before anything else is awaited, so the list never reads the
		// note back before dictation holds its result.
		results.set(id, recording);
		latest = id;
		void forgetOld();
		void finish(id, {
			durationMs,
			turn: Promise.race([before, wait(TURN_WAIT_MS)]),
			ended,
		}).finally(delivered);
		return Ok({ recording: false, id });
	}

	/**
	 * Delete the recordings older than the settings keep, if they keep a
	 * limit. No one waits on it, so a failure is kept as `oldNotDeleted`
	 * until a later run goes through.
	 */
	async function forgetOld() {
		const keepDays = (await currentSettings())['recordings.keepDays'];
		const deleted =
			keepDays === null
				? undefined
				: await runMutation(queryClient, recordingsMutations.deleteOlderThan, {
						keepDays,
						// A recording still being transcribed keeps its files until it is done.
						except: [...results.keys()].filter(busy),
					});
		oldNotDeleted = deleted?.error?.message;
	}

	/**
	 * Transcribe the saved recording `id` again, on this computer or with
	 * the server, then clean up, save and deliver its text. Its note says
	 * how long it is; audio with no note has no length to keep. The note is
	 * left as it is until there is new text, so a try that fails never
	 * erases the text it holds.
	 */
	async function transcribe(id: string) {
		if (busy(id)) return;
		const read = await recordings.read(id);
		if (busy(id)) return;
		const durationMs = read.data?.recording.durationMs ?? 0;
		results.set(id, { status: 'transcribing', durationMs });
		await finish(id, { durationMs, kept: read.data?.text });
	}

	/**
	 * Finish the recording `id`, which `results` says is transcribing:
	 * transcribe it, clean up its text, save it and deliver it. Each end is
	 * settled as the recording's result and written to its note. With
	 * neither a model nor a server set up, it is kept, and its result says
	 * where to set one.
	 *
	 * It shares its steps with `textOf` and saves the text between them:
	 * the dictionary's words go as hints, its replacements apply to the
	 * text, which is saved before anything else; then the cleanup model,
	 * when set up, gets a few seconds to clean it up, and the replacements
	 * apply again. When cleanup is skipped, fails, or answers something it
	 * cannot trust, the person gets the text without it.
	 *
	 * The text always reaches the clipboard. With paste at the cursor on,
	 * the paste keys are then pressed in the app in front, unless that app
	 * is Whispering itself; a paste that cannot be made leaves the text on
	 * the clipboard and says so.
	 *
	 * A recording carries one problem, the first that happened: the
	 * microphone ending it, then cleanup, then the paste. Text always goes
	 * out, even when its note cannot be written; the result then says so
	 * in place of any other problem, since no note can.
	 *
	 * `turn` resolves when the takes before this one are delivered, `ended`
	 * is why the microphone ended the take, when it did, and `kept` is the
	 * text the note already holds, when this is not the first try.
	 */
	async function finish(
		id: string,
		{
			durationMs,
			turn = Promise.resolve(),
			ended,
			kept = '',
		}: {
			durationMs: number;
			turn?: Promise<void>;
			ended?: EndedProblem;
			kept?: string;
		},
	) {
		// Deleting the recording takes its result out; nothing is written
		// for it after that.
		const gone = () => !busy(id);
		/**
		 * Make `recording` the result and write it to the note with `text`;
		 * answers why the note could not be written, when it could not. An
		 * end with no text leaves a note that holds some as it is.
		 */
		const settle = async (recording: Recording, text = '') => {
			if (gone()) return;
			results.set(id, recording);
			if (!text && kept) return;
			const saved = await save({ id, recording, text });
			if (saved.error) console.warn(saved.error.message);
			return saved.error?.message;
		};
		try {
			const settings = await currentSettings();
			const chosen = transcriber(settings);
			if (!chosen)
				return await settle({
					status: 'kept',
					durationMs,
					problem: ended ?? 'NoTranscriber',
				});
			const { data, error } = await heard(
				{ kind: 'recording', id },
				chosen,
				settings,
			);
			if (error !== null)
				return await settle({
					status: 'failed',
					durationMs,
					problem: SETTINGS_PROBLEM[error.name] ?? 'NotTranscribed',
					reason: error.message,
				});
			const { original, replaced, words } = data;
			if (!original)
				return await settle({
					status: 'kept',
					durationMs,
					problem: ended ?? 'NoSpeech',
				});

			// The text is saved before cleanup or delivery is tried. When it
			// cannot be, it still goes out: the words matter more than the note.
			const server = cleanupFor(settings, replaced);
			const textNotSaved = await settle(
				{ status: server ? 'cleaning' : 'transcribing', durationMs },
				replaced,
			);

			let text = replaced;
			let problem:
				| { problem: EndedProblem }
				| { problem: 'NotCleaned'; reason: string }
				| undefined = ended && { problem: ended };
			if (server) {
				const cleaned = await clean(server, replaced, words);
				if (cleaned.notCleaned === undefined) text = cleaned.text;
				else problem ??= { problem: 'NotCleaned', reason: cleaned.notCleaned };
			}

			await turn;
			if (gone()) return;
			const pasting =
				(await currentSettings())['output.paste'] && !document.hasFocus();
			const copied = await copyText(text);
			if (copied.error !== null)
				return await settle(
					{
						status: 'failed',
						durationMs,
						problem: 'NotCopied',
						reason: copied.error.message,
					},
					text,
				);
			const pasted = pasting ? await paste.press() : undefined;
			const rest = {
				durationMs,
				...(original === text ? {} : { original }),
			};
			const recording: Extract<Recording, { status: 'pasted' | 'copied' }> =
				pasted?.error
					? {
							status: 'copied',
							...rest,
							...(problem ?? {
								problem: 'NotPasted',
								reason: pasted.error.message,
							}),
						}
					: { status: pasting ? 'pasted' : 'copied', ...rest, ...problem };
			const notSaved = await settle(recording, text);
			// This write carries the whole text, so only its failure leaves the
			// note without it: with none of it when the first write failed too,
			// else with the text from before cleanup. The note cannot say so.
			const unsaved =
				notSaved === undefined
					? undefined
					: textNotSaved !== undefined
						? 'TextNotSaved'
						: text !== replaced
							? 'CleanedNotSaved'
							: undefined;
			if (notSaved !== undefined && unsaved && results.get(id) === recording)
				results.set(id, {
					status: recording.status,
					...rest,
					problem: unsaved,
					reason: notSaved,
				});
		} catch (thrown) {
			// A step that throws still ends the recording, and says so.
			await settle({
				status: 'failed',
				durationMs,
				problem: 'NotTranscribed',
				reason: thrown instanceof Error ? thrown.message : String(thrown),
			});
		}
	}

	/**
	 * Drop what became of the recording `id`'s take, and its transcription
	 * under way, if any, so its text is not written after the recording is
	 * deleted. Call it before the delete, and after a person saves their own
	 * text over the take's.
	 */
	function forget(id: string) {
		results.delete(id);
		if (latest === id) latest = undefined;
	}

	/** Stop the take under way and delete what it recorded. */
	async function cancel(): Answer<{ cancelled: boolean }> {
		if (mic.kind !== 'recording') return Ok({ cancelled: false });
		mic = { kind: 'stopping' };
		const { data, error } = await recorder.stop();
		close({ playSound: false });
		if (error)
			return fail(DictationError.RecordingNotStopped({ cause: error }));
		const removed = await runMutation(queryClient, recordingsMutations.delete, {
			id: data.id,
		});
		if (removed.error)
			return fail(DictationError.RecordingNotDeleted({ cause: removed.error }));
		return Ok({ cancelled: true });
	}

	/**
	 * Start a take, or stop the one under way. Answers once the take state
	 * changed: recording when the microphone opened, or not
	 * recording with the saved take's id. While a take is starting or
	 * stopping, it answers where that change is headed.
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

	/** Write a recording's note, in the recordings' one write queue. */
	const save = (note: Note) =>
		runMutation(queryClient, recordingsMutations.write, note);

	return {
		take: () => mic,
		level: () => level,
		silent: () => silent,
		outcome: () => outcome,
		/** What became of the recording `id`, when it was worked on since the app opened. */
		result: (id: string) => results.get(id),
		/** Why the old recordings the settings no longer keep are still here, if deleting them failed. */
		oldNotDeleted: () => oldNotDeleted,

		toggle,

		hold,

		cancel,

		/** Delete the recordings older than the settings keep; the app's frame asks as it opens. */
		forgetOld,

		/** Clear the latest outcome. Each recording keeps its own result. */
		dismiss() {
			latest = undefined;
		},

		/** Transcribe the saved recording `id` again, then clean up, save and deliver its text. */
		transcribe: (id: string) => void transcribe(id),

		textOf,

		forget,
	};
}

export const dictation = createDictation();
