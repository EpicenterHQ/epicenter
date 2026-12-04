import { expect, test } from 'bun:test';
import type { Recording } from './platform/notes.ts';
import {
	type ByProblem,
	resultOf,
	type Shown,
	showOutcome,
	showResult,
} from './take-result';

const SETTINGS = {
	label: 'Set up transcription',
	href: '/settings/transcription',
};

/**
 * What a recording of each status and problem shows, given the reason
 * `why` wherever one may be given. Typed by `ByProblem`, so a status or
 * problem added in Rust does not compile until it is expected here.
 */
const EXPECTED: ByProblem<Shown> = {
	transcribing: { none: { tone: 'busy', label: 'Transcribing' } },
	cleaning: { none: { tone: 'busy', label: 'Cleaning up' } },
	pasted: {
		none: { tone: 'good', label: 'Pasted', detail: 'Why.' },
		NotCleaned: {
			tone: 'warn',
			label: 'Pasted without cleanup',
			detail: 'Why.',
		},
		CleanedNotSaved: {
			tone: 'warn',
			label: 'Pasted, cleanup not saved',
			detail: 'Why.',
		},
		MicrophoneEnded: { tone: 'warn', label: 'Pasted', detail: 'Why.' },
	},
	copied: {
		none: { tone: 'good', label: 'Copied', detail: 'Why.' },
		NotPasted: { tone: 'warn', label: 'Copied, not pasted', detail: 'Why.' },
		NotCleaned: {
			tone: 'warn',
			label: 'Copied without cleanup',
			detail: 'Why.',
		},
		CleanedNotSaved: {
			tone: 'warn',
			label: 'Copied, cleanup not saved',
			detail: 'Why.',
		},
		MicrophoneEnded: { tone: 'warn', label: 'Copied', detail: 'Why.' },
	},
	kept: {
		NoSpeech: { tone: 'warn', label: 'No speech heard', detail: 'Why.' },
		NoTranscriber: {
			tone: 'warn',
			label: 'Recording kept, no text',
			detail: 'Why.',
			fix: SETTINGS,
		},
		Interrupted: { tone: 'warn', label: 'Interrupted', detail: 'Why.' },
	},
	failed: {
		NotTranscribed: {
			tone: 'bad',
			label: 'Could not transcribe',
			detail: 'Why.',
		},
		NoKey: { tone: 'bad', label: 'Needs a key', detail: 'Why.', fix: SETTINGS },
		NoModel: {
			tone: 'bad',
			label: 'Needs a model',
			detail: 'Why.',
			fix: SETTINGS,
		},
		NotCopied: { tone: 'bad', label: 'Saved, not copied', detail: 'Why.' },
	},
};

/** Each status and problem `EXPECTED` names, as a recording that gives the reason `why`. */
const everyRecording = () =>
	Object.entries(EXPECTED).flatMap(([status, byProblem]) =>
		Object.entries(byProblem).map(([problem, expected]) => {
			const busy = status === 'transcribing' || status === 'cleaning';
			const recording = {
				status,
				durationMs: 1000,
				...(problem === 'none' ? {} : { problem }),
				...(busy ? {} : { reason: 'Why' }),
			} as Recording;
			return { recording, expected };
		}),
	);

test('every status and problem has its own tone, words, reason and fix', () => {
	for (const { recording, expected } of everyRecording())
		expect(showResult(recording), JSON.stringify(recording)).toEqual(expected);
});

test('no two results read alike on the pill, but one the microphone ended, which reads as where its text went', () => {
	const noted = everyRecording()
		.filter(({ recording }) => recording.problem !== 'MicrophoneEnded')
		.map(({ expected }) => expected.label);
	expect(new Set(noted).size).toBe(noted.length);
});

test('a recording with no reason of its own gives ours for its problem, or none', () => {
	const without = (recording: Recording) => showResult(recording).detail;
	expect(without({ status: 'pasted', durationMs: 1 })).toBeUndefined();
	expect(
		without({ status: 'kept', durationMs: 1, problem: 'NoSpeech' }),
	).toBeUndefined();
	expect(
		without({ status: 'copied', durationMs: 1, problem: 'NotPasted' }),
	).toBeUndefined();
	expect(
		without({ status: 'kept', durationMs: 1, problem: 'NoTranscriber' }),
	).toBe('No transcription server is set.');
	expect(
		without({ status: 'kept', durationMs: 1, problem: 'Interrupted' }),
	).toBe('Whispering closed before it finished.');
	expect(
		without({ status: 'pasted', durationMs: 1, problem: 'MicrophoneEnded' }),
	).toBe('Microphone stopped. Audio kept.');
});

test("the microphone's name for why it ended reads as a sentence, wherever it is the reason", () => {
	expect(
		showResult({
			status: 'copied',
			durationMs: 1,
			problem: 'MicrophoneEnded',
			reason: 'deviceDisconnected',
		}),
	).toEqual({
		tone: 'warn',
		label: 'Copied',
		detail: 'Microphone disconnected. Audio kept.',
	});
	expect(
		showResult({
			status: 'kept',
			durationMs: 1,
			problem: 'NoSpeech',
			reason: 'storageFailed',
		}).detail,
	).toBe('Disk full. Audio kept.');
	// A reason that only looks like an object's own key is a reason like any other.
	expect(
		showResult({
			status: 'failed',
			durationMs: 1,
			problem: 'NotTranscribed',
			reason: 'toString',
		}).detail,
	).toBe('toString.');
});

test('a reason that already ends its sentence is left as it is', () => {
	expect(
		showResult({
			status: 'copied',
			durationMs: 1,
			problem: 'NotPasted',
			reason: 'macOS has not allowed pasting.',
		}).detail,
	).toBe('macOS has not allowed pasting.');
});

test('a note left unfinished by a session that ended reads as interrupted, and a live result wins', () => {
	const note: Recording = { status: 'cleaning', durationMs: 4200 };
	expect(resultOf(undefined, note)).toEqual({
		status: 'kept',
		durationMs: 4200,
		problem: 'Interrupted',
	});
	expect(
		resultOf(undefined, { status: 'transcribing', durationMs: 7 }),
	).toEqual({ status: 'kept', durationMs: 7, problem: 'Interrupted' });
	// Dictation is working on it now, so it is what its note says.
	expect(resultOf(note, note)).toBe(note);
	const copied: Recording = { status: 'copied', durationMs: 4200 };
	expect(resultOf(undefined, copied)).toBe(copied);
	expect(resultOf(copied, note)).toBe(copied);
	expect(resultOf(undefined, undefined)).toBeUndefined();
});

test('a take that made no recording is bad, named for the step, and gives its own message', () => {
	expect(
		showOutcome({
			failure: { name: 'RecordingNotDeleted', message: 'The file is in use' },
		}),
	).toEqual({
		tone: 'bad',
		label: 'Could not discard the recording',
		detail: 'The file is in use.',
	});
	const labels = (
		[
			'RecordingNotStarted',
			'RecordingNotFinished',
			'RecordingNotStopped',
			'RecordingNotSaved',
			'RecordingNotDeleted',
		] as const
	).map(
		(name) =>
			showOutcome({ failure: { name, message: 'x', fix: undefined } }).label,
	);
	expect(new Set(labels).size).toBe(5);
});

test('a microphone that would not open offers its settings', () => {
	const fix = { label: 'Open settings', href: '/settings/microphone' };
	expect(
		showOutcome({
			failure: { name: 'RecordingNotStarted', message: 'No microphone', fix },
		}).fix,
	).toEqual(fix);
});

test('a recording step the microphone cut short says the microphone, not the recorder', () => {
	for (const name of ['RecordingNotFinished', 'RecordingNotSaved'] as const)
		expect(
			showOutcome({
				failure: { name, message: 'the recording could not be written' },
				ended: 'streamFailed',
			}),
		).toMatchObject({ detail: 'Microphone stopped. Audio kept.' });
	// Any other failure gives its own reason, which explains its label.
	expect(
		showOutcome({
			failure: { name: 'RecordingNotStopped', message: 'It hung' },
			ended: 'streamFailed',
		}).detail,
	).toBe('It hung.');
});

test("the latest take's recording reads as the recording does", () => {
	const recording: Recording = {
		status: 'copied',
		durationMs: 1,
		problem: 'NotPasted',
		reason: 'macOS has not allowed pasting',
	};
	expect(showOutcome({ id: 'a', recording })).toEqual(showResult(recording));
});
