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
 * A call answers a Result. Take outcomes remain available as state and go
 * to `onNotice` listeners, along with recorder interruptions and failures
 * that have no caller. The main window's layout decides what to toast.
 */
import { timeId } from '@epicenter/core/time';
import { SvelteSet } from 'svelte/reactivity';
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
	FailedReason,
	Fix,
	HandsFree,
	NotCleaned,
	Outcome,
	Take,
	TextFailure,
	Toggled,
} from './dictation-view';
import { copyText, local, media, paste, recorder, servers } from './platform';
import type { LocalError, LocalFailure } from './platform/local/local';
import {
	type EndedReason,
	HEARD,
	type HeardTake,
	type RecorderError,
	type StoppedRecording,
} from './platform/recorder/recorder';
import type {
	AudioSource,
	ServerError,
	ServersError,
} from './platform/servers/servers';
import {
	queryClient,
	recordingsMutations,
	settingsQueries,
	textFilesQueries,
} from './queries';
import { sounds } from './sounds';
import type { Server } from './transcription-server';

/** A hold-to-talk press shorter than this is not a take. */
const TAP_MS = 300;

/**
 * A take hands-free started with less voice in it than this was a cough, a
 * door or a key press, and is deleted without being transcribed. A short
 * word ("yes") runs longer.
 */
const MIN_VOICED_MS = 150;

/**
 * How long a finished take waits for the takes before it to be delivered.
 * Past this it goes out of turn, so one stuck request cannot hold back
 * everything said after it.
 */
const TURN_WAIT_MS = 30_000;

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** How long a take may send only silence before the screens point it out. */
const QUIET_MS = 3000;

/** What a browser tab says of hands-free, which the recorder plugin does. */
const NO_HANDS_FREE: HandsFree = {
	kind: 'unavailable',
	why: 'Hands-free needs the desktop app.',
};

export const SERVER_SETTINGS: Fix = {
	label: 'Set up transcription',
	href: '/settings/transcription',
};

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
 * Each dictation error names the step that failed. Its message says what
 * went wrong at that step.
 */
export const DictationError = defineErrors({
	/** The microphone did not open for a take. */
	RecordingNotStarted: ({ cause }: { cause: RecorderError }) => ({
		message: extractErrorMessage(cause),
		fix: microphoneFix(cause),
	}),
	/** The microphone did not open for hands-free. */
	ListeningNotStarted: ({ cause }: { cause: RecorderError }) => ({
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
	/** A take thrown away, or one hands-free dropped, could not be deleted. */
	RecordingNotDeleted: ({ cause }: { cause: unknown }) => ({
		message: extractErrorMessage(cause),
	}),
	/** The recordings older than the settings keep could not be deleted. */
	OldRecordingsNotDeleted: ({ cause }: { cause: unknown }) => ({
		message: extractErrorMessage(cause),
	}),
	/** The cleaned-up text was delivered, but could not be saved over the transcript. */
	CleanedTextNotSaved: ({ cause }: { cause: unknown }) => ({
		message: extractErrorMessage(cause),
	}),
});
/** A dictation call's answer. */
type Answer<T> = Promise<Result<T, DictationFailure>>;

type TakeOutcome = Exclude<Outcome, { kind: 'none' }>;

/** What the layout hears as a take progresses or work runs without a caller. */
export type Notice =
	| { kind: 'outcome'; outcome: TakeOutcome }
	/** The microphone ended a take, or hands-free, on its own; what was recorded is kept. */
	| { kind: 'ended'; handsFree: boolean; reason: EndedReason }
	/** Work that runs after a call answered, or that no call started, failed. */
	| { kind: 'failed'; error: DictationFailure };

/** The settings, from the cache once they are read; the defaults when they cannot be read. */
async function currentSettings() {
	const { data } = await runQuery(queryClient, settingsQueries.read());
	return data ?? DEFAULTS;
}

/** What the model or the server answered instead of text. */
type HeardError = LocalError | LocalFailure | ServerError | ServersError;

/** Why `textOf` has no text, as `TextFailure` names it for screens and actions. */
export const TextError = defineErrors({
	/** Neither a model on this computer nor a server is set up. */
	NoTranscriber: () => ({
		message: 'No transcription server is set.',
		fix: SERVER_SETTINGS,
	}),
	/** The model or the server answered an error; the message is its own. */
	NotTranscribed: ({ cause }: { cause: HeardError }) => ({
		message: cause.message,
		fix: needsOf(cause) ? SERVER_SETTINGS : undefined,
	}),
});

/** What Settings can fix about a transcription error, as the pill calls it. */
function needsOf(error: HeardError) {
	switch (error.name) {
		case 'Unauthorized':
			return 'Needs a key';
		case 'ModelMissing':
			return 'Needs a model';
		case 'Unavailable':
			return 'Needs a server';
		default:
			return undefined;
	}
}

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
 * the text is `replaced` as it was, and `notCleaned` says why.
 */
async function clean(
	server: Server,
	replaced: string,
	words: Dictionary,
): Promise<{ text: string; notCleaned?: NotCleaned }> {
	const prompt =
		(await runQuery(queryClient, textFilesQueries.read(CLEANUP_PROMPT))).data ??
		DEFAULT_PROMPT;
	const { data: cleaned, error } = await servers.complete(server, {
		instructions: cleanupInstructions(prompt, words.hints),
		text: replaced,
		timeoutMs: cleanupTimeoutMs(replaced),
	});
	if (error)
		return {
			text: replaced,
			notCleaned: {
				why: error.message,
				fix: error.name === 'Unauthorized' ? SERVER_SETTINGS : undefined,
			},
		};
	const rejected = rejectCleaned(cleaned, replaced);
	if (rejected) return { text: replaced, notCleaned: { why: rejected } };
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
	if (!chosen) return TextError.NoTranscriber();
	const { data, error } = await heard({ kind: 'file', path }, chosen, settings);
	if (error !== null) return TextError.NotTranscribed({ cause: error });
	const { original, replaced, words } = data;
	if (!original) return Ok('');
	const server = cleanupFor(settings, replaced);
	return Ok(server ? (await clean(server, replaced, words)).text : replaced);
}

/** One hands-free session: what it has delivered so far, phrase by phrase. */
type Session = { phrases: string[] };

/**
 * The microphone, and what it is doing. It is one value, so every press
 * asks one question, and nothing can start while the microphone is still
 * opening or closing. A press then changes nothing.
 */
type Mic =
	| { kind: 'idle' }
	/** Opening, for a take or, with `session`, for hands-free. */
	| { kind: 'starting'; session?: Session }
	| { kind: 'recording'; startedAt: number; trigger: 'toggle' | 'hold' }
	/** Hands-free; `phraseAt` is when the phrase under way began, if one is. */
	| { kind: 'listening'; session: Session; phraseAt?: number }
	/** Closing; `take` when a take or a phrase was under way, so the screens show it stopping. */
	| { kind: 'stopping'; take: boolean };

function createDictation() {
	// Raw: `mic` is only ever replaced, and must hold the very session its
	// phrases hold, not a reactive copy of it.
	let mic = $state.raw<Mic>({ kind: 'idle' });
	let outcome = $state<Outcome>({ kind: 'none' });
	/**
	 * The recordings whose audio is with the server now. It is apart from
	 * `mic`, so the next take can start while the last one transcribes.
	 * Deleting a recording takes it out, and a transcript that arrives for
	 * an id no longer here is dropped.
	 */
	const transcribing = new SvelteSet<string>();
	/** The recordings whose text is with the cleanup model now; each is also in `transcribing`. */
	const cleaning = new SvelteSet<string>();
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
	/** Who hears dictation notices. */
	const listeners = new Set<(notice: Notice) => void>();

	function tell(notice: Notice) {
		// A listener that throws must not stop the take that told it.
		for (const listener of listeners) {
			try {
				listener(notice);
			} catch (error) {
				console.error(error);
			}
		}
	}

	function settle(next: TakeOutcome) {
		outcome = next;
		tell({ kind: 'outcome', outcome: next });
	}

	/** Pass on the failure of work nobody waits on. */
	function unanswered(result: Result<unknown, DictationFailure>) {
		if (result.error) tell({ kind: 'failed', error: result.error });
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

	/** Get the microphone ready to open for a take or a hands-free session. */
	async function open() {
		level = 0;
		silent = false;
		const { microphone } = await currentSettings();
		await pauseMedia();
		return microphone ?? null;
	}

	/** Free the microphone once the recorder stops. */
	function close({ resetLevel = false, playSound = true } = {}) {
		mic = { kind: 'idle' };
		if (resetLevel) level = 0;
		resumeMedia();
		if (playSound) void sound('stop');
	}

	/** Open the microphone for a take; answers once it records, or why it does not. */
	async function start(trigger: 'toggle' | 'hold'): Answer<Toggled> {
		mic = { kind: 'starting' };
		let heardAt = Date.now();
		const device = await open();
		const { error } = await recorder.start(timeId(), {
			device,
			onEnded: (reason) => {
				tell({ kind: 'ended', handsFree: false, reason });
				void stop().then(unanswered);
			},
			onLevel: (next) => {
				level = next;
				const now = Date.now();
				if (next > HEARD) heardAt = now;
				silent = now - heardAt > QUIET_MS;
			},
		});
		if (error) {
			mic = { kind: 'idle' };
			resumeMedia();
			return DictationError.RecordingNotStarted({ cause: error });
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

	/** Stop the take under way and save it; answers once it is saved. */
	async function stop(): Answer<Toggled> {
		if (mic.kind !== 'recording') return Ok({ recording: false });
		mic = { kind: 'stopping', take: true };
		const { data, error } = await recorder.stop();
		close();
		if (error) return DictationError.RecordingNotFinished({ cause: error });
		return keep(data);
	}

	/**
	 * Save the finished take `recording`, then transcribe and deliver it.
	 * `session` is the hands-free session that heard it, if one did. Answers once it is
	 * saved; what transcription makes of it is `outcome`.
	 *
	 * Takes are transcribed side by side and delivered in the order they
	 * were made: each waits for the one before it, so a long sentence that
	 * takes longer to transcribe still lands before the short one after it.
	 */
	async function keep(
		{ id, durationMs }: StoppedRecording,
		session?: Session,
	): Answer<{ recording: false; id: string }> {
		const voice = session !== undefined;
		// Taken now, before anything is awaited, so turns follow take order.
		const before = lastDelivery;
		let delivered = () => {};
		lastDelivery = new Promise<void>((done) => {
			delivered = done;
		});
		const saved = await runMutation(queryClient, recordingsMutations.add, {
			id,
			durationMs,
		});
		if (saved.error) {
			delivered();
			settle({
				kind: 'failed',
				reason: 'notSaved',
				id,
				label: 'Not saved',
				why: saved.error.message,
				voice,
			});
			return DictationError.RecordingNotSaved({ cause: saved.error });
		}
		void forgetOld().then(unanswered);
		void transcribe(id, {
			session,
			turn: Promise.race([before, wait(TURN_WAIT_MS)]),
		}).finally(delivered);
		return Ok({ recording: false, id });
	}

	/** Delete the recordings older than the settings keep, if they keep a limit. */
	async function forgetOld(): Answer<undefined> {
		const keepDays = (await currentSettings())['recordings.keepDays'];
		if (keepDays === null) return Ok(undefined);
		const deleted = await runMutation(
			queryClient,
			recordingsMutations.deleteOlderThan,
			// A recording still being transcribed keeps its files until it is done.
			{ keepDays, except: [...transcribing] },
		);
		if (deleted.error)
			return DictationError.OldRecordingsNotDeleted({ cause: deleted.error });
		return Ok(undefined);
	}

	/**
	 * Keep a take hands-free heard, unless it holds too little voice to be
	 * speech: that one is deleted here, before any model or server hears it.
	 */
	async function keepHeard(
		{ id, durationMs, voicedMs }: HeardTake,
		session: Session,
	): Answer<unknown> {
		if (voicedMs >= MIN_VOICED_MS) return keep({ id, durationMs }, session);
		// The one place audio is deleted unasked, so it always leaves a line.
		console.info(
			`Hands-free dropped take ${id}: a voice for ${voicedMs} ms of ${durationMs} ms.`,
		);
		const removed = await runMutation(queryClient, recordingsMutations.delete, {
			id,
		});
		if (removed.error)
			return DictationError.RecordingNotDeleted({ cause: removed.error });
		return Ok(undefined);
	}

	/**
	 * Turn hands-free on: the microphone stays open, and each phrase spoken
	 * is a take that ends on a pause and is delivered like any other. The
	 * next phrase can start while the last one is transcribed. Music stays
	 * paused for as long as it listens, since a song would be heard as speech.
	 */
	async function listen(): Answer<{ listening: boolean }> {
		const handsFree = recorder.handsFree;
		if (!handsFree || mic.kind !== 'idle')
			return Ok({ listening: listening() });
		// Each session is its own: a phrase still transcribing when the next
		// session starts joins the text of the one that heard it.
		const session: Session = { phrases: [] };
		const ours = () =>
			(mic.kind === 'starting' || mic.kind === 'listening') &&
			mic.session === session;
		/** The microphone ended while it was still opening; turn off once open. */
		let ended = false;
		mic = { kind: 'starting', session };
		const device = await open();
		const { error } = await handsFree.start({
			device,
			onLevel: (next) => {
				level = next;
			},
			onSpeech: () => {
				if (ours()) mic = { kind: 'listening', session, phraseAt: Date.now() };
			},
			onPhrase: (heard) => {
				if (ours()) mic = { kind: 'listening', session };
				void keepHeard(heard, session).then(unanswered);
			},
			onEnded: (reason) => {
				if (!ours()) return;
				tell({ kind: 'ended', handsFree: true, reason });
				if (mic.kind === 'starting') ended = true;
				else void unlisten().then(unanswered);
			},
		});
		if (error) {
			mic = { kind: 'idle' };
			resumeMedia();
			return DictationError.ListeningNotStarted({ cause: error });
		}
		// A phrase may already have begun.
		if (mic.kind === 'starting') mic = { kind: 'listening', session };
		void sound('start');
		if (ended) void unlisten().then(unanswered);
		return Ok({ listening: true });
	}

	/**
	 * Turn hands-free off, keeping a phrase under way; answers once it is
	 * saved. The microphone counts as busy until it has closed.
	 */
	async function unlisten(): Answer<{ listening: boolean }> {
		const handsFree = recorder.handsFree;
		if (!handsFree || mic.kind !== 'listening')
			return Ok({ listening: listening() });
		const { session, phraseAt } = mic;
		mic = { kind: 'stopping', take: phraseAt !== undefined };
		const { data, error } = await handsFree.stop();
		close({ resetLevel: true });
		if (error) return DictationError.RecordingNotFinished({ cause: error });
		if (data) {
			const { error } = await keepHeard(data, session);
			if (error) return Err(error);
		}
		return Ok({ listening: false });
	}

	/** Whether hands-free is on, or turning on. */
	function listening() {
		return (
			mic.kind === 'listening' || (mic.kind === 'starting' && !!mic.session)
		);
	}

	/**
	 * Turn hands-free on or off. While the microphone opens or closes, it
	 * changes nothing and answers where hands-free is headed.
	 */
	function setHandsFree(on: boolean): Answer<{ listening: boolean }> {
		return on ? listen() : unlisten();
	}

	/**
	 * Put the take `id`'s `text` where the person wants it, and record where
	 * it went in `outcome`, with `told` (what else the person should hear of
	 * it). It always reaches the clipboard. With paste at the cursor on, the
	 * paste keys are then pressed in the app in front, unless that app is
	 * Whispering itself; a paste that cannot be made leaves the text on the
	 * clipboard and says so.
	 *
	 * In a hands-free session without paste, the clipboard holds everything
	 * `session` has heard so far, joined by spaces. With paste, each phrase is pasted on
	 * its own, with a space before every one but the first, and the
	 * clipboard is left holding that phrase: writing the whole session after
	 * the keys would race an app that reads the clipboard late.
	 */
	async function deliver(
		id: string,
		text: string,
		session: Session | undefined,
		told: { notCleaned?: NotCleaned; original?: string },
	) {
		const voice = session !== undefined;
		const settings = await currentSettings();
		const pasting =
			settings['output.paste'] && paste.available && !document.hasFocus();
		const piece = session && session.phrases.length > 0 ? ` ${text}` : text;
		session?.phrases.push(text);
		const whole = session ? session.phrases.join(' ') : text;

		const copied = await copyText(pasting ? piece : whole);
		if (copied.error !== null) {
			settle({
				kind: 'failed',
				reason: 'notCopied',
				id,
				label: 'Not copied',
				why: `The transcript is saved, but it could not be copied: ${copied.error.message}`,
				voice,
			});
			return;
		}
		const pasted = pasting ? await paste.press() : undefined;
		settle(
			pasted?.error
				? {
						kind: 'copiedInstead',
						id,
						why: pasted.error.message,
						voice,
						...told,
					}
				: {
						kind: 'delivered',
						id,
						to: pasting ? 'cursor' : 'clipboard',
						at: Date.now(),
						voice,
						...told,
					},
		);
	}

	/**
	 * Transcribe the recording `id`, on this computer or with the server,
	 * clean up its transcript, save it and copy it. With neither set up, the
	 * outcome says the recording is kept and where to set one.
	 *
	 * It shares its steps with `textOf` and saves the transcript between
	 * them: the dictionary's words go as hints, its replacements apply to the text,
	 * which is saved before anything else; then the cleanup model, when set
	 * up, gets a few seconds to clean it up, and the replacements apply
	 * again. When cleanup is skipped, fails, or answers something it cannot
	 * trust, the person gets the text without it.
	 */
	async function transcribe(
		id: string,
		{
			session,
			turn = Promise.resolve(),
		}: {
			/** The hands-free session that heard it: the outcome says so, so the layout stays quiet. */
			session?: Session;
			/** Resolves when the takes before this one have been delivered. */
			turn?: Promise<unknown>;
		} = {},
	) {
		const voice = session !== undefined;
		function fail(reason: FailedReason, label: string, why: string, fix?: Fix) {
			settle({ kind: 'failed', reason, id, label, why, fix, voice });
		}

		const settings = await currentSettings();
		const chosen = transcriber(settings);
		if (!chosen) {
			const { message, fix } = TextError.NoTranscriber().error;
			return fail('noTranscriber', 'Needs a server', message, fix);
		}
		if (transcribing.has(id)) return;
		transcribing.add(id);
		settle({ kind: 'transcribing', id });
		// Deleting the recording takes its id out of `transcribing`; nothing
		// is written for it after that.
		const gone = () => !transcribing.has(id);
		try {
			const { data, error } = await heard(
				{ kind: 'recording', id },
				chosen,
				settings,
			);
			if (gone()) return;
			if (error !== null) {
				const needs = needsOf(error);
				return fail(
					'notTranscribed',
					needs ?? 'Not transcribed',
					error.message,
					needs ? SERVER_SETTINGS : undefined,
				);
			}
			const { original, replaced, words } = data;
			if (!original)
				return fail('noSpeech', 'No speech heard', 'No speech was heard.');
			const saved = await save({ id, transcript: replaced, original });
			if (saved.error)
				return fail('transcriptNotSaved', 'Not saved', saved.error.message);

			let delivered = replaced;
			/** Why the text went out without cleanup, when cleanup was asked to run. */
			let notCleaned: NotCleaned | undefined;
			const server = cleanupFor(settings, replaced);
			if (server) {
				cleaning.add(id);
				const cleaned = await clean(server, replaced, words);
				cleaning.delete(id);
				if (gone()) return;
				notCleaned = cleaned.notCleaned;
				if (!notCleaned) {
					delivered = cleaned.text;
					// The text without cleanup is already saved; copy the cleaned-up
					// text even when saving it fails, and say so.
					const saved = await save({
						id,
						transcript: delivered,
						original,
					});
					if (saved.error)
						unanswered(
							DictationError.CleanedTextNotSaved({ cause: saved.error }),
						);
				}
			}

			await turn;
			if (gone()) return;
			await deliver(id, delivered, session, {
				notCleaned,
				original: !notCleaned && delivered !== original ? original : undefined,
			});
		} finally {
			transcribing.delete(id);
			cleaning.delete(id);
		}
	}

	/** Stop the take under way and delete what it recorded. */
	async function cancel(): Answer<{ cancelled: boolean }> {
		if (mic.kind !== 'recording') return Ok({ cancelled: false });
		mic = { kind: 'stopping', take: true };
		const { data, error } = await recorder.stop();
		close({ playSound: false });
		if (error) return DictationError.RecordingNotStopped({ cause: error });
		const removed = await runMutation(queryClient, recordingsMutations.delete, {
			id: data.id,
		});
		if (removed.error)
			return DictationError.RecordingNotDeleted({ cause: removed.error });
		return Ok({ cancelled: true });
	}

	/**
	 * Start a take, or stop the one under way. While hands-free listens, it turns hands-free off. Answers once the
	 * take state changed: recording when the microphone opened, or not
	 * recording with the saved take's id. While a take is starting or
	 * stopping, it answers where that change is headed.
	 */
	async function toggle(): Answer<Toggled> {
		if (mic.kind === 'listening') {
			const { error } = await unlisten();
			if (error) return Err(error);
			return Ok({ recording: false });
		}
		if (mic.kind === 'idle') return start('toggle');
		if (mic.kind === 'recording') return stop();
		return Ok({ recording: mic.kind === 'starting' && !mic.session });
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

	/** Save a transcript of a recording, in the recordings' one write queue. */
	const save = (change: {
		id: string;
		transcript: string;
		original?: string;
	}) => runMutation(queryClient, recordingsMutations.setTranscript, change);

	return {
		take: (): Take => {
			switch (mic.kind) {
				case 'listening':
					return mic.phraseAt === undefined
						? { kind: 'idle' }
						: { kind: 'recording', startedAt: mic.phraseAt, trigger: 'voice' };
				case 'starting':
					return mic.session ? { kind: 'idle' } : mic;
				case 'stopping':
					return mic.take ? { kind: 'stopping' } : { kind: 'idle' };
				default:
					return mic;
			}
		},
		level: () => level,
		silent: () => silent,
		handsFree: (): HandsFree =>
			!recorder.handsFree
				? NO_HANDS_FREE
				: listening()
					? { kind: 'listening' }
					: { kind: 'off' },
		outcome: () => outcome,

		toggle,

		hold,

		cancel,

		/** Delete the recordings older than the settings keep; the app's frame asks as it opens. */
		forgetOld,

		dismiss() {
			outcome = { kind: 'none' };
		},

		setHandsFree,

		/** Subscribe to dictation notices. Returns the unsubscribe function. */
		onNotice(listener: (notice: Notice) => void) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},

		/** Whether the recording `id` is with the server now. */
		isTranscribing(id: string) {
			return transcribing.has(id);
		},

		/** Whether the recording `id`'s text is with the cleanup model now. */
		isCleaning(id: string) {
			return cleaning.has(id);
		},

		/** Transcribe the recording `id`, then clean up, save and copy its text. */
		transcribe: (id: string) => void transcribe(id),

		textOf,

		/**
		 * Drop the transcription of `id` under way, if any, so its text is
		 * not written after the recording is deleted. Call it before the delete.
		 */
		forget(id: string) {
			transcribing.delete(id);
			if (outcome.kind !== 'none' && outcome.id === id)
				outcome = { kind: 'none' };
		},
	};
}

export const dictation = createDictation();
