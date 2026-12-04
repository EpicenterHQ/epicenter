/**
 * One of everything a recording can show, as plain data, for the
 * development page of every state (`States.svelte`). The recordings are
 * keyed by status and problem (`ByProblem`), and the other tables by their
 * types, so a new status, problem, failure, reason the microphone ends a
 * take or step of a take does not compile until it has a sample here, and
 * then it is on the page.
 */
import type { Fix, Take } from './dictation-view';
import type { Recording } from './platform/notes.ts';
import type { EndedReason } from './platform/recorder.ts';
import type { ByProblem, Outcome, Unrecorded } from './take-result';

const TEXT = 'Remind me to send the invoice before Friday.';

/** What a sample adds to its status and problem; `text` is the note's body. */
type Rest = { reason?: string; original?: string; text?: string };

/** Every status and problem, each as dictation would write it. */
const RECORDINGS: ByProblem<Rest> = {
	transcribing: { none: {} },
	cleaning: { none: { text: TEXT } },
	pasted: {
		none: { text: TEXT, original: 'remind me to send the invoice b4 friday' },
		NotCleaned: { text: TEXT, reason: 'The cleanup server took too long' },
		CleanedNotSaved: { text: TEXT, reason: 'No space left on the disk' },
		MicrophoneEnded: { text: TEXT, reason: 'deviceDisconnected' },
	},
	copied: {
		none: { text: TEXT },
		NotPasted: { text: TEXT, reason: 'macOS has not allowed pasting' },
		NotCleaned: {
			text: TEXT,
			reason: 'The cleanup server refused the API key',
		},
		CleanedNotSaved: { text: TEXT, reason: 'No space left on the disk' },
		MicrophoneEnded: { text: TEXT, reason: 'deviceDisconnected' },
	},
	kept: {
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

/** Every reason the microphone ends a take on its own. */
const ENDED: Record<EndedReason, true> = {
	deviceDisconnected: true,
	permissionRevoked: true,
	streamFailed: true,
	storageFailed: true,
};

/** A recording, the text its note holds, and what to call it on the page. */
export type RecordingSample = {
	label: string;
	recording: Recording;
	text: string;
};

const DURATION_MS = 17_000;

/** Every recording: each status with each problem, then each way the microphone ends one. */
export const RECORDING_SAMPLES: RecordingSample[] = [
	...Object.entries(RECORDINGS).flatMap(([status, samples]) =>
		Object.entries(samples).map(([problem, { text = '', ...rest }]) => ({
			label: problem === 'none' ? status : `${status}, ${problem}`,
			// The table's keys are the union's own statuses and problems.
			recording: {
				status,
				durationMs: DURATION_MS,
				...(problem === 'none' ? {} : { problem }),
				...rest,
			} as Recording,
			text,
		})),
	),
	...Object.keys(ENDED).flatMap((reason): RecordingSample[] => [
		{
			label: `copied, ended by ${reason}`,
			recording: {
				status: 'copied',
				durationMs: DURATION_MS,
				problem: 'MicrophoneEnded',
				reason,
			},
			text: TEXT,
		},
		{
			label: `no speech, ended by ${reason}`,
			recording: {
				status: 'kept',
				durationMs: DURATION_MS,
				problem: 'NoSpeech',
				reason,
			},
			text: '',
		},
	]),
];

const MICROPHONE: Fix = {
	label: 'Open settings',
	href: '/settings/microphone',
};

/** Every failure that makes no recording, each as dictation would make it, some more than one way. */
const FAILURES: {
	[N in Unrecorded['name']]: (Omit<Extract<Unrecorded, { name: N }>, 'name'> & {
		ended?: EndedReason;
	})[];
} = {
	RecordingNotStarted: [
		{ message: 'No microphone was found', fix: MICROPHONE },
		{ message: 'Microphone access is off', fix: undefined },
	],
	RecordingNotFinished: [
		{ message: 'The recorder stopped answering' },
		{ message: 'The recorder stopped answering', ended: 'deviceDisconnected' },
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
