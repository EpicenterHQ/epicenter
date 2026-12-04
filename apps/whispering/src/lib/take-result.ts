/**
 * What became of a recording, in words. A recording's note says it as a
 * `Recording` (its status, and the one problem it met; defined in Rust,
 * `recordings.rs`), and `showResult` is the one place that puts one into
 * words: the pill and the main window both draw from it, so neither can
 * say something the other does not.
 *
 * A take that made no recording (the microphone would not open, or its
 * note could not be written) has no note to say it: it is an `Outcome`
 * with a failure, worded by `showOutcome`.
 *
 * Nothing here reads live state: a result is worded from plain data.
 */
import type { DictationFailure, Fix } from './dictation-view';
import type { EndedProblem, Recording } from './platform/notes.ts';

/** Where transcription is set up: the fix for a recording it could not be made for. */
export const SERVER_SETTINGS: Fix = {
	label: 'Set up transcription',
	href: '/settings/transcription',
};

type Status = Recording['status'];
type Of<S extends Status> = Extract<Recording, { status: S }>;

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
function forProblem<T>(table: ByProblem<T>, recording: Recording): T {
	// The table's type holds an entry for every pair; the lookup cannot show it.
	const byProblem: Partial<Record<string, T>> = table[recording.status];
	return byProblem[recording.problem ?? 'none'] as T;
}

/**
 * A failure that leaves no recording to show it on: the microphone did not
 * open, the recorder did not hand the take back, its note could not be
 * written, or a saved one could not be transcribed again.
 */
export type Unrecorded = Extract<
	DictationFailure,
	{
		name:
			| 'RecordingNotStarted'
			| 'RecordingNotFinished'
			| 'RecordingNotStopped'
			| 'RecordingNotSaved'
			| 'RecordingNotTranscribed'
			| 'RecordingNotDeleted';
	}
>;

/**
 * What became of the latest take: the recording it made, as its note says
 * or as a try at transcribing again came to, or the failure of a take that
 * made none, with why the microphone ended it when it did.
 */
export type Outcome =
	| { id: string; recording: Recording }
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
	},
	copied: {
		none: { label: 'Copied' },
		...whenEnded('Copied'),
		NotCleaned: { label: 'Copied without cleanup' },
		NotPasted: { label: 'Copied, not pasted' },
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
	RecordingNotTranscribed: 'Could not transcribe the recording again',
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
export function showResult(recording: Recording): Shown {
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
