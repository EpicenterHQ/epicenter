/**
 * One of everything a recording can show, as plain data, for the
 * development page of every state (`States.svelte`). The recordings are
 * keyed by status and problem (`ByProblem`), and the other tables by their
 * types, so a new status, problem, failure or step of a take does not
 * compile until it has a sample here, and then it is on the page.
 */
import type { Fix, Take } from './dictation-view';
import type { EndedProblem, Recording } from './platform/notes.ts';
import type {
	ByProblem,
	LiveRecording,
	Outcome,
	Unrecorded,
} from './take-result';

const TEXT = 'Remind me to send the invoice before Friday.';

/** What a sample adds to its status and problem; `text` is the note's body. */
type Rest = { reason?: string; original?: string; text?: string };

/** A recording the microphone ended, with or without text. */
const ended = (rest: Rest): Record<EndedProblem, Rest> => ({
	MicrophoneDisconnected: rest,
	MicrophoneAccessOff: rest,
	MicrophoneStopped: rest,
	DiskFull: rest,
});

/** Every status and problem, each as dictation would make it. */
const RECORDINGS: ByProblem<Rest> = {
	transcribing: { none: {} },
	cleaning: { none: { text: TEXT } },
	pasted: {
		none: { text: TEXT, original: 'remind me to send the invoice b4 friday' },
		...ended({ text: TEXT }),
		NotCleaned: { text: TEXT, reason: 'The cleanup server took too long' },
		TextNotSaved: { text: TEXT, reason: 'No space left on the disk' },
		CleanedNotSaved: { text: TEXT, reason: 'No space left on the disk' },
	},
	copied: {
		none: { text: TEXT },
		...ended({ text: TEXT }),
		NotCleaned: {
			text: TEXT,
			reason: 'The cleanup server refused the API key',
		},
		NotPasted: { text: TEXT, reason: 'macOS has not allowed pasting' },
		TextNotSaved: { text: TEXT, reason: 'No space left on the disk' },
		CleanedNotSaved: { text: TEXT, reason: 'No space left on the disk' },
	},
	kept: {
		...ended({}),
		NoSpeech: {},
		NoTranscriber: {},
		Interrupted: { text: TEXT },
	},
	failed: {
		NotTranscribed: {
			reason: 'The server answered 500: the model is overloaded',
		},
		NoKey: { reason: 'The server refused the API key' },
		NoModel: { reason: 'The model is not downloaded' },
		NotCopied: { text: TEXT, reason: 'The clipboard is busy' },
	},
};

/** A result, the note and text its file holds, and what to call it on the page. */
export type RecordingSample = {
	label: string;
	recording: LiveRecording;
	note: Recording;
	text: string;
};

const DURATION_MS = 17_000;

/** Every recording: each status with each problem. */
export const RECORDING_SAMPLES: RecordingSample[] = Object.entries(
	RECORDINGS,
).flatMap(([status, samples]) =>
	Object.entries(samples).map(([problem, { text = '', ...rest }]) => {
		// The table's keys are the union's own statuses and problems.
		const recording = {
			status,
			durationMs: DURATION_MS,
			...(problem === 'none' ? {} : { problem }),
			...rest,
		} as LiveRecording;
		return {
			label: problem === 'none' ? status : `${status}, ${problem}`,
			recording,
			// Text whose note could not be written leaves the note as the
			// last write that landed left it.
			note:
				problem === 'TextNotSaved' || problem === 'CleanedNotSaved'
					? { status: 'cleaning', durationMs: DURATION_MS }
					: (recording as Recording),
			text,
		};
	}),
);

const MICROPHONE: Fix = {
	label: 'Open settings',
	href: '/settings/microphone',
};

/** Every failure that makes no recording, each as dictation would make it, some more than one way. */
const FAILURES: {
	[N in Unrecorded['name']]: (Omit<Extract<Unrecorded, { name: N }>, 'name'> & {
		ended?: EndedProblem;
	})[];
} = {
	RecordingNotStarted: [
		{ message: 'No microphone was found', fix: MICROPHONE },
		{ message: 'Microphone access is off', fix: undefined },
	],
	RecordingNotFinished: [
		{ message: 'The recorder stopped answering' },
		{
			message: 'The recorder stopped answering',
			ended: 'MicrophoneDisconnected',
		},
	],
	RecordingNotStopped: [{ message: 'The recorder stopped answering' }],
	RecordingNotSaved: [{ message: 'No space left on the disk' }],
	RecordingNotDeleted: [{ message: 'The file is in use' }],
};

/** A take that made no recording, and what to call it on the page. */
type FailureSample = { label: string; outcome: Outcome };

/** Every failure that makes no recording. */
export const FAILURE_SAMPLES: FailureSample[] = Object.entries(
	FAILURES,
).flatMap(([name, failures]) =>
	failures.map(({ ended, ...failure }, index) => ({
		label: failures.length > 1 ? `${name} (${index + 1})` : name,
		outcome: { failure: { name, ...failure } as Unrecorded, ended },
	})),
);

/** A take as the pill hears of it. */
type TakeSample = { label: string; take: Take; silent?: boolean };

/** Every step of a take under way; `startedAt` is filled in when shown. */
const TAKES: {
	[K in Exclude<Take['kind'], 'idle'>]: Record<
		string,
		Omit<Extract<Take, { kind: K }>, 'kind' | 'startedAt'> & {
			silent?: boolean;
		}
	>;
} = {
	starting: { starting: {} },
	recording: {
		recording: { trigger: 'toggle' },
		'recording, key held': { trigger: 'hold' },
		'recording, no sound': { trigger: 'toggle', silent: true },
	},
	stopping: { saving: {} },
};

/** Every step of a take, with a recording that began `startedAt`. */
export const takeSamples = (startedAt: number): TakeSample[] =>
	Object.entries(TAKES).flatMap(([kind, samples]) =>
		Object.entries(samples).map(([label, { silent, ...rest }]) => ({
			label,
			silent,
			take: { kind, startedAt, ...rest } as Take,
		})),
	);
