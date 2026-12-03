/**
 * One of everything a take can show, as plain data: for the development
 * page of every state (`States.svelte`) and for tests. Each table is keyed
 * by its type, so a new failure, a new kind of result, a new reason the
 * microphone ends a take or a new step of a take does not compile until
 * it has a sample here, and then it is on the page.
 */
import type { DictationFailure, Fix, Take } from './dictation-view';
import type { EndedReason } from './platform/recorder.ts';
import type { TakeResult } from './take-result';

type Kind<K extends TakeResult['kind']> = Extract<TakeResult, { kind: K }>;
type Failure<N extends DictationFailure['name']> = Extract<
	DictationFailure,
	{ name: N }
>;

const TRANSCRIPTION: Fix = {
	label: 'Set up transcription',
	href: '/settings/transcription',
};
const MICROPHONE: Fix = {
	label: 'Open settings',
	href: '/settings/microphone',
};

/** Every failure, each as dictation would make it, some more than one way. */
export const FAILURES: {
	[N in DictationFailure['name']]: Omit<Failure<N>, 'name'>[];
} = {
	RecordingNotStarted: [
		{ message: 'No microphone was found', fix: MICROPHONE },
		{ message: 'The microphone is in use by another app', fix: undefined },
	],
	RecordingNotFinished: [{ message: 'The recorder stopped answering' }],
	RecordingNotStopped: [{ message: 'The recorder stopped answering' }],
	RecordingNotSaved: [{ message: 'No space left on the disk' }],
	RecordingNotDeleted: [{ message: 'The file is in use' }],
	NoTranscriber: [
		{ message: 'No transcription server is set.', fix: TRANSCRIPTION },
	],
	NotTranscribed: [
		{
			message: 'The server answered 500: the model is overloaded',
			missing: undefined,
			fix: undefined,
		},
		{
			message: 'The server refused the API key',
			missing: 'key',
			fix: TRANSCRIPTION,
		},
		{
			message: 'The model is not downloaded',
			missing: 'model',
			fix: TRANSCRIPTION,
		},
	],
	NoSpeech: [{ message: 'No speech was heard.' }],
	TranscriptNotSaved: [{ message: 'No space left on the disk' }],
	TranscriptNotCopied: [
		{
			message:
				'The transcript is saved, but it could not be copied: the clipboard is busy',
		},
	],
};

/** Every other kind of result, by what the sample shows. */
const RESULTS: {
	[K in Exclude<TakeResult['kind'], 'failed'>]: Record<
		string,
		Omit<Kind<K>, 'kind'>
	>;
} = {
	transcribing: {
		transcribing: { cleaning: false },
		'cleaning up': { cleaning: true },
	},
	delivered: {
		pasted: { to: 'cursor' },
		copied: { to: 'clipboard' },
		'not pasted': {
			to: 'clipboard',
			notPasted: 'macOS has not allowed Whispering to paste',
		},
		'not cleaned up': {
			to: 'cursor',
			notCleaned: { why: 'The cleanup server took too long' },
		},
		'not cleaned up, with a fix': {
			to: 'clipboard',
			notCleaned: {
				why: 'The cleanup server refused the API key',
				fix: TRANSCRIPTION,
			},
		},
		'cleaned-up text not saved': {
			to: 'cursor',
			cleanedNotSaved: 'No space left on the disk',
		},
		'everything at once': {
			to: 'clipboard',
			notPasted: 'macOS has not allowed Whispering to paste',
			notCleaned: { why: 'The cleanup server took too long' },
			ended: 'deviceDisconnected',
		},
	},
};

/** Every reason the microphone ends a take on its own. */
const ENDED: Record<EndedReason, true> = {
	deviceDisconnected: true,
	permissionRevoked: true,
	streamFailed: true,
	storageFailed: true,
};

/** A result and what to call it on the page. */
export type ResultSample = { label: string; result: TakeResult };

/** Every result: under way, delivered each way, ended by the microphone, and every failure. */
export const RESULT_SAMPLES: ResultSample[] = [
	...Object.entries(RESULTS).flatMap(([kind, samples]) =>
		Object.entries(samples).map(([label, rest]) => ({
			label,
			result: { kind, ...rest } as TakeResult,
		})),
	),
	...Object.keys(ENDED).flatMap((reason) => {
		const ended = reason as EndedReason;
		return [
			{
				label: `copied, ended by ${ended}`,
				result: { kind: 'delivered', to: 'clipboard', ended },
			},
			{
				label: `no speech, ended by ${ended}`,
				result: {
					kind: 'failed',
					error: { name: 'NoSpeech', message: 'No speech was heard.' },
					ended,
				},
			},
		] satisfies ResultSample[];
	}),
	...Object.entries(FAILURES).flatMap(([name, failures]) =>
		failures.map((failure, index) => ({
			label: failures.length > 1 ? `${name} (${index + 1})` : name,
			result: {
				kind: 'failed',
				error: { name, ...failure } as DictationFailure,
			} satisfies TakeResult,
		})),
	),
];

/** A take as the pill hears of it. */
export type TakeSample = { label: string; take: Take; silent?: boolean };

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
