/**
 * One of everything a recording can show, as plain data, for the
 * development page of every state (`States.svelte`). The recordings are
 * keyed by status, and the other tables by their types, so a new status,
 * failure or step of a recording does not compile until it has a sample here,
 * and then it is on the page. Which problems a status is shown with is
 * this table's own list of what the worker writes: the type allows any.
 */

import type {
	Ended,
	Microphone,
	NotRecorded,
	NotRecordedName,
	Problem,
	Step_Serialize as Recording,
} from './bindings.gen.ts';
import type { Status } from './result';

const TEXT = 'Remind me to send the invoice before Friday.';

/** What a sample adds to its status and problem; `text` is the note's body. */
type Rest = { reason?: string; original?: string; text?: string };

/** A recording the microphone ended, with or without text. */
const ended = (rest: Rest): Record<Ended, Rest> => ({
	MicrophoneDisconnected: rest,
	MicrophoneAccessOff: rest,
	MicrophoneStopped: rest,
	DiskFull: rest,
});

/** Every status, with each problem dictation makes it with. */
const RECORDINGS: Record<Status, Partial<Record<Problem | 'none', Rest>>> = {
	transcribing: { none: {} },
	cleaning: { none: { text: TEXT } },
	pasted: {
		none: { text: TEXT, original: 'remind me to send the invoice b4 friday' },
		...ended({ text: TEXT }),
		NotCleaned: { text: TEXT, reason: 'The cleanup server took too long' },
	},
	transcribed: {
		none: { text: TEXT },
		...ended({ text: TEXT }),
		NotCleaned: { text: TEXT, reason: 'The cleanup server took too long' },
	},
	copied: {
		none: { text: TEXT },
		...ended({ text: TEXT }),
		NotCleaned: {
			text: TEXT,
			reason: 'The cleanup server refused the API key',
		},
		NotPasted: { text: TEXT, reason: 'macOS has not allowed pasting' },
	},
	kept: {
		...ended({}),
		NoSpeech: {},
		NoTranscriber: {},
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

/** A note's front matter and text, and what to call it on the page. */
export type RecordingSample = {
	label: string;
	recording: Recording;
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
		} as Recording;
		return {
			label: problem === 'none' ? status : `${status}, ${problem}`,
			recording,
			text,
		};
	}),
);

/** Every failure that makes no recording, each as it arrives, some more than one way. */
const FAILURES: {
	[N in NotRecordedName]: { message: string; ended?: Ended }[];
} = {
	NoMicrophone: [{ message: 'No microphone was found' }],
	NotStarted: [
		{ message: 'Microphone access is off' },
		{ message: 'The microphone did not start. Try again.' },
	],
	NotSaved: [
		{ message: 'No space left on the disk' },
		{ message: 'No space left on the disk', ended: 'DiskFull' },
	],
};

/** A press that made no recording, and what to call it on the page. */
type FailureSample = { label: string; failure: NotRecorded };

/** Every failure that makes no recording. */
export const FAILURE_SAMPLES: FailureSample[] = Object.entries(
	FAILURES,
).flatMap(([name, failures]) =>
	failures.map(({ message, ended = null }, index) => ({
		label: failures.length > 1 ? `${name} (${index + 1})` : name,
		// The table's keys are the failure's own names.
		failure: { name: name as NotRecordedName, message, ended },
	})),
);

/** The microphone as the pill hears of it. */
type MicrophoneSample = { label: string; microphone: Microphone };

/** Every step of a recording under way; `startedAt` and the level are filled in when shown. */
const MICROPHONE_SAMPLES: {
	[K in Exclude<Microphone['kind'], 'idle'>]: Record<
		string,
		Omit<
			Extract<Microphone, { kind: K }>,
			'kind' | 'startedAt' | 'level' | 'silent'
		> & {
			silent?: boolean;
		}
	>;
} = {
	opening: { starting: {} },
	listening: {
		recording: { id: 'sample' },
		'recording, no sound': { id: 'silent', silent: true },
	},
	closing: { saving: {} },
};

/** Every step of a recording under way, for one that began `startedAt`. */
export const microphoneSamples = (startedAt: number): MicrophoneSample[] =>
	Object.entries(MICROPHONE_SAMPLES).flatMap(([kind, samples]) =>
		Object.entries(samples).map(([label, { silent = false, ...rest }]) => ({
			label,
			microphone: { kind, startedAt, level: 0, silent, ...rest } as Microphone,
		})),
	);
