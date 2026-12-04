/**
 * What became of a recording, in words. A recording's note says it as a
 * `Recording` (its status, and the one problem it met; defined in Rust,
 * `recordings.rs`), and `showResult` is the one place that puts one into
 * words: the pill and the main window both draw from it, so neither can
 * say something the other does not.
 *
 * Two things have no note to say them. A take that made no recording (the
 * microphone would not open, or its note could not be written) is an
 * `Outcome` with a failure, worded by `showOutcome`. And text that went out
 * while its note could not be written is an `Unsaved` result, which
 * dictation holds until the app closes.
 *
 * Nothing here reads live state, so a recording read from a file is shown
 * the same way as one dictation holds in memory.
 */
import type { DictationFailure, Fix } from './dictation-view';
import type { EndedProblem, Recording } from './platform/notes.ts';

/** Where transcription is set up: the fix for a recording it could not be made for. */
export const SERVER_SETTINGS: Fix = {
	label: 'Set up transcription',
	href: '/settings/transcription',
};

/**
 * Text that went out while its note could not be written, so no note can
 * say it: `TextNotSaved` when the note holds none of the text, and
 * `CleanedNotSaved` when it holds the text from before cleanup. `reason`
 * is the storage's own message. It is known only until the app closes.
 */
export type Unsaved = {
	[S in 'pasted' | 'copied']: {
		status: S;
		durationMs: number;
		original?: string;
		problem: 'TextNotSaved' | 'CleanedNotSaved';
		reason: string;
	};
}['pasted' | 'copied'];

/** What became of a recording, as its note says it or as only dictation knows it. */
export type LiveRecording = Recording | Unsaved;

type Status = LiveRecording['status'];
type Of<S extends Status> = Extract<LiveRecording, { status: S }>;

/** The problems a recording of status `S` can carry, and `none` when it may carry none. */
type ProblemKey<S extends Status> =
	| NonNullable<Of<S>['problem']>
	| (undefined extends Of<S>['problem'] ? 'none' : never);

/**
 * One `T` for every status and problem a recording can have. A new status
 * or problem in Rust does not compile here until it has its own.
 */
export type ByProblem<T> = { [S in Status]: Record<ProblemKey<S>, T> };

/** `table`'s entry for `recording`'s status and problem. */
function forProblem<T>(table: ByProblem<T>, recording: LiveRecording): T {
	// The table's type holds an entry for every pair; the lookup cannot show it.
	const byProblem: Partial<Record<string, T>> = table[recording.status];
	return byProblem[recording.problem ?? 'none'] as T;
}

/**
 * A failure that leaves no recording to show it on: the microphone did not
 * open, the recorder did not hand the take back, or its note could not be
 * written.
 */
export type Unrecorded = Extract<
	DictationFailure,
	{
		name:
			| 'RecordingNotStarted'
			| 'RecordingNotFinished'
			| 'RecordingNotStopped'
			| 'RecordingNotSaved'
			| 'RecordingNotDeleted';
	}
>;

/**
 * What became of the latest take: the recording it made, or the failure
 * of a take that made none, with why the microphone ended it when it did.
 */
export type Outcome =
	| { id: string; recording: LiveRecording }
	| { id?: undefined; failure: Unrecorded; ended?: EndedProblem };

/**
 * How a result reads: `busy` is still under way, `good` needs no one's
 * attention, `warn` is worth reading and nothing is broken (the text went
 * out another way than asked, or there was nothing to transcribe), and
 * `bad` means a step failed.
 */
type Tone = 'busy' | 'good' | 'warn' | 'bad';

/** A result as a person reads it. */
export type Shown = {
	tone: Tone;
	/** A few words that fit the pill. */
	label: string;
	/** The reason, when there is one to give: one short sentence. */
	detail?: string;
	/** Where to repair the cause, when Settings can. */
	fix?: Fix;
};

/**
 * Why the microphone ended a recording on its own, in the few words the
 * pill can hold. What reached the disk stays there whatever came next, so
 * "kept" is true even of a take that then could not be finished or saved.
 */
const ENDED: Record<EndedProblem, string> = {
	MicrophoneDisconnected: 'Microphone disconnected. Audio kept.',
	MicrophoneAccessOff: 'Microphone access off. Audio kept.',
	MicrophoneStopped: 'Microphone stopped. Audio kept.',
	DiskFull: 'Disk full. Audio kept.',
};

/** The words for one status and problem. */
type Words = {
	label: string;
	/** The reason in our words, for when the recording gives none of its own. */
	detail?: string;
	fix?: Fix;
};

/** A recording the microphone ended reads as `label`, with why it ended. */
const whenEnded = (label: string): Record<EndedProblem, Words> => ({
	MicrophoneDisconnected: { label, detail: ENDED.MicrophoneDisconnected },
	MicrophoneAccessOff: { label, detail: ENDED.MicrophoneAccessOff },
	MicrophoneStopped: { label, detail: ENDED.MicrophoneStopped },
	DiskFull: { label, detail: ENDED.DiskFull },
});

/** What each status and problem is called. */
const WORDS: ByProblem<Words> = {
	transcribing: { none: { label: 'Transcribing' } },
	cleaning: { none: { label: 'Cleaning up' } },
	pasted: {
		none: { label: 'Pasted' },
		...whenEnded('Pasted'),
		NotCleaned: { label: 'Pasted without cleanup' },
		TextNotSaved: { label: 'Pasted, not saved' },
		CleanedNotSaved: { label: 'Pasted, cleanup not saved' },
	},
	copied: {
		none: { label: 'Copied' },
		...whenEnded('Copied'),
		NotCleaned: { label: 'Copied without cleanup' },
		NotPasted: { label: 'Copied, not pasted' },
		TextNotSaved: { label: 'Copied, not saved' },
		CleanedNotSaved: { label: 'Copied, cleanup not saved' },
	},
	kept: {
		...whenEnded('Recording kept, no text'),
		NoSpeech: { label: 'No speech heard' },
		NoTranscriber: {
			label: 'Recording kept, no text',
			detail: 'No transcription server is set.',
			fix: SERVER_SETTINGS,
		},
		Interrupted: {
			label: 'Interrupted',
			detail: 'Whispering closed before it finished.',
		},
	},
	failed: {
		NotTranscribed: { label: 'Could not transcribe' },
		NoKey: { label: 'Needs a key', fix: SERVER_SETTINGS },
		NoModel: { label: 'Needs a model', fix: SERVER_SETTINGS },
		NotCopied: { label: 'Saved, not copied' },
	},
};

/** What each failure that made no recording is called. Its reason is the error's own message. */
const UNRECORDED: Record<Unrecorded['name'], string> = {
	RecordingNotStarted: 'Could not start recording',
	RecordingNotFinished: 'Could not finish the recording',
	RecordingNotStopped: 'Could not stop the recording',
	RecordingNotSaved: 'Could not save the recording',
	RecordingNotDeleted: 'Could not discard the recording',
};

/** End a reason with a full stop. */
const sentence = (text: string | undefined) =>
	text && (/[.!?]$/.test(text) ? text : `${text}.`);

/**
 * The words for `recording`, the same on the pill and in the main window.
 * The tone comes from the status and whether there is a problem: a failed
 * step is bad, a kept recording or a problem is worth reading, and text
 * that went out with no problem is good. The reason is the recording's own
 * `reason`, the cause's message, else ours for its problem.
 */
export function showResult(recording: LiveRecording): Shown {
	const { status, problem, reason } = recording;
	const words = forProblem(WORDS, recording);
	const tone: Tone =
		status === 'transcribing' || status === 'cleaning'
			? 'busy'
			: status === 'failed'
				? 'bad'
				: status === 'kept' || problem
					? 'warn'
					: 'good';
	const detail = sentence(reason) ?? words.detail;
	return {
		tone,
		label: words.label,
		...(detail ? { detail } : {}),
		...(words.fix ? { fix: words.fix } : {}),
	};
}

/**
 * The words for the latest take: its recording's, or its failure's when it
 * made no recording. When the microphone ended a take, that explains a
 * recording that could not be finished or saved, and the step's own
 * message is left to the log.
 */
export function showOutcome(outcome: Outcome): Shown {
	if (outcome.id !== undefined) return showResult(outcome.recording);
	const { failure } = outcome;
	const cut =
		failure.name === 'RecordingNotFinished' ||
		failure.name === 'RecordingNotSaved'
			? outcome.ended && ENDED[outcome.ended]
			: undefined;
	const detail = cut ?? sentence(failure.message);
	const fix = 'fix' in failure ? failure.fix : undefined;
	return {
		tone: 'bad',
		label: UNRECORDED[failure.name],
		...(detail ? { detail } : {}),
		...(fix ? { fix } : {}),
	};
}

/**
 * What to show for a recording: what dictation holds for it in memory
 * (`live`), else what its note says. A note still `transcribing` or
 * `cleaning` that nothing here is working on was left by a session that
 * ended first, so it reads as kept and interrupted; the file is not
 * rewritten.
 */
export function resultOf(
	live: LiveRecording | undefined,
	note: Recording | undefined,
): LiveRecording | undefined {
	if (live) return live;
	if (note?.status === 'transcribing' || note?.status === 'cleaning')
		return {
			status: 'kept',
			durationMs: note.durationMs,
			problem: 'Interrupted',
		};
	return note;
}
