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
	Microphone_Serialize as Microphone,
	NotRecordedName,
	Problem,
	Step_Serialize as Recording,
} from './bindings.gen.ts';

const TEXT = 'Remind me to send the invoice before Friday.';

/** What a sample adds to its status and problem; `text` is the transcript. */
type Rest = { reason?: string; original?: string; text?: string };

/** A recording the microphone ended, with or without text. */
const ended = (rest: Rest): Record<Ended, Rest> => ({
	MicrophoneDisconnected: rest,
	MicrophoneAccessOff: rest,
	MicrophoneStopped: rest,
	DiskFull: rest,
});

/** Every status, with each problem dictation makes it with. */
const RECORDINGS: Record<
	Recording['status'],
	Partial<Record<Problem | 'none', Rest>>
> = {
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

/** Every recording: each status with each problem. */
export const RECORDING_SAMPLES = Object.entries(RECORDINGS).flatMap(
	([status, samples]) =>
		Object.entries(samples).map(([problem, { text = '', ...rest }]) => {
			// The table's keys are the union's own statuses and problems.
			const recording = {
				status,
				durationMs: 17_000,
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

/** Every failure that makes no recording. */
export const FAILURE_SAMPLES = Object.entries(FAILURES).flatMap(
	([name, failures]) =>
		failures.map(({ message, ended = null }, index) => ({
			label: failures.length > 1 ? `${name} (${index + 1})` : name,
			// The table's keys are the failure's own names.
			failure: { name: name as NotRecordedName, message, ended },
		})),
);

/** Keep every active microphone state on the development page. */
export function microphoneSamples(startedAt: number) {
	const listening = { kind: 'listening', startedAt, level: 0 } as const;
	const samples = {
		opening: [{ label: 'starting', microphone: { kind: 'opening' } }],
		listening: [
			{
				label: 'recording',
				microphone: { ...listening, id: 'sample', silent: false },
			},
			{
				label: 'recording, no sound',
				microphone: { ...listening, id: 'silent', silent: true },
			},
		],
		closing: [{ label: 'saving', microphone: { kind: 'closing' } }],
	} satisfies Record<
		Exclude<Microphone['kind'], 'idle'>,
		{ label: string; microphone: Microphone }[]
	>;
	return Object.values(samples).flat();
}
