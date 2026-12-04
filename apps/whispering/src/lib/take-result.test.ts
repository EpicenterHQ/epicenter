import { expect, test } from 'bun:test';
import type { DictationFailure } from './dictation-view';
import { REASON_MAX, showResult, type TakeResult } from './take-result';
import { FAILURES, RESULT_SAMPLES } from './take-result-samples';

const SETTINGS = {
	label: 'Set up transcription',
	href: '/settings/transcription',
};

const failed = (error: DictationFailure): TakeResult => ({
	kind: 'failed',
	error,
});

test('a take under way says which step it is at', () => {
	expect(showResult({ kind: 'transcribing', cleaning: false })).toEqual({
		tone: 'busy',
		label: 'Transcribing',
	});
	expect(showResult({ kind: 'transcribing', cleaning: true }).label).toBe(
		'Cleaning up',
	);
});

test('a clean delivery says where the text went and nothing else', () => {
	expect(showResult({ kind: 'delivered', to: 'cursor' })).toEqual({
		tone: 'good',
		label: 'Pasted',
	});
	expect(showResult({ kind: 'delivered', to: 'clipboard' })).toEqual({
		tone: 'good',
		label: 'Copied',
	});
});

test('text that went out without cleanup says why and where to fix it', () => {
	expect(
		showResult({
			kind: 'delivered',
			to: 'cursor',
			notCleaned: { why: 'The key was refused', fix: SETTINGS },
		}),
	).toEqual({
		tone: 'warn',
		label: 'Pasted without cleanup',
		detail: 'The key was refused.',
		fix: SETTINGS,
	});
});

test('a paste that did not land says the text is copied, and the one reason that explains it', () => {
	expect(
		showResult({
			kind: 'delivered',
			to: 'clipboard',
			notPasted: 'macOS has not allowed pasting',
		}),
	).toEqual({
		tone: 'warn',
		label: 'Copied, not pasted',
		detail: 'macOS has not allowed pasting.',
	});
	expect(
		showResult({
			kind: 'delivered',
			to: 'clipboard',
			notPasted: 'macOS has not allowed pasting.',
			notCleaned: { why: 'It took too long' },
			cleanedNotSaved: 'The disk is full',
		}).detail,
	).toBe('macOS has not allowed pasting.');
	expect(
		showResult({
			kind: 'delivered',
			to: 'cursor',
			cleanedNotSaved: 'The disk is full',
			ended: 'deviceDisconnected',
		}),
	).toEqual({
		tone: 'warn',
		label: 'Pasted',
		detail: 'Cleaned text not saved: The disk is full.',
	});
});

test('a take the microphone ended says so, however it went on', () => {
	const kept = {
		detail: 'The microphone was disconnected, but the audio is kept.',
		brief: 'Microphone disconnected. Audio kept.',
	};
	expect(
		showResult({
			kind: 'delivered',
			to: 'cursor',
			ended: 'deviceDisconnected',
		}),
	).toEqual({ tone: 'warn', label: 'Pasted', ...kept });
	expect(
		showResult({
			kind: 'transcribing',
			cleaning: false,
			ended: 'deviceDisconnected',
		}),
	).toEqual({ tone: 'busy', label: 'Transcribing', ...kept });
	expect(
		showResult({
			...failed({ name: 'NoSpeech', message: 'No speech was heard.' }),
			ended: 'storageFailed',
		}).brief,
	).toBe('Disk full. Audio kept.');
});

test('a recording step the microphone cut short says the microphone, not the recorder', () => {
	for (const name of ['RecordingNotFinished', 'RecordingNotSaved'] as const)
		expect(
			showResult({
				...failed({ name, message: 'the recording could not be written' }),
				ended: 'streamFailed',
			}),
		).toMatchObject({
			detail: 'The microphone stopped working, but the audio is kept.',
			brief: 'Microphone stopped. Audio kept.',
		});
	// Any other failure gives its own reason, which explains its label.
	expect(
		showResult({
			...failed({
				name: 'NotTranscribed',
				message: 'The server said 500',
				missing: undefined,
				fix: undefined,
			}),
			ended: 'streamFailed',
		}),
	).toEqual({
		tone: 'bad',
		label: 'Could not transcribe',
		detail: 'The server said 500.',
	});
});

test('every reason Whispering words is one short sentence, on the pill too', () => {
	for (const { label, result } of RESULT_SAMPLES) {
		const { detail = '', brief = '' } = showResult(result);
		expect(
			`${label}: ${Math.max(detail.length, brief.length) <= REASON_MAX}`,
		).toBe(`${label}: true`);
	}
});

test('no speech warns with nothing more to read', () => {
	expect(
		showResult(failed({ name: 'NoSpeech', message: 'No speech was heard.' })),
	).toEqual({ tone: 'warn', label: 'No speech heard' });
});

test('a recording kept without a transcriber warns and offers the fix', () => {
	expect(
		showResult(
			failed({
				name: 'NoTranscriber',
				message: 'No transcription server is set.',
				fix: SETTINGS,
			}),
		),
	).toEqual({
		tone: 'warn',
		label: 'Recording kept, no text',
		detail: 'No transcription server is set.',
		fix: SETTINGS,
	});
});

test('a transcription failure names what Settings lacks, when that is the cause', () => {
	const error = {
		name: 'NotTranscribed',
		message: 'The server said 401',
	} as const;
	expect(
		showResult(failed({ ...error, missing: 'key', fix: SETTINGS })),
	).toEqual({
		tone: 'bad',
		label: 'Needs a key',
		detail: 'The server said 401.',
		fix: SETTINGS,
	});
	expect(
		showResult(failed({ ...error, missing: 'model', fix: SETTINGS })).label,
	).toBe('Needs a model');
	expect(
		showResult(failed({ ...error, missing: undefined, fix: undefined })),
	).toEqual({
		tone: 'bad',
		label: 'Could not transcribe',
		detail: 'The server said 401.',
	});
});

test('a failed step is bad, named for the step, and gives its own message', () => {
	expect(
		showResult(
			failed({
				name: 'TranscriptNotCopied',
				message: 'Saved, but not copied: denied',
			}),
		),
	).toEqual({
		tone: 'bad',
		label: 'Could not copy the transcript',
		detail: 'Saved, but not copied: denied.',
	});
});

test('no two failures read alike on the pill', () => {
	const names = Object.keys(FAILURES) as DictationFailure['name'][];
	const labels = names.map(
		(name) =>
			showResult(failed({ name, message: 'x' } as DictationFailure)).label,
	);
	expect(labels.every(Boolean)).toBe(true);
	expect(new Set(labels).size).toBe(names.length);
});

test('a microphone that would not open offers its settings', () => {
	const fix = { label: 'Open settings', href: '/settings/microphone' };
	expect(
		showResult(
			failed({ name: 'RecordingNotStarted', message: 'No microphone', fix }),
		).fix,
	).toEqual(fix);
});

test('every sample result has its own name and words to show', () => {
	const labels = RESULT_SAMPLES.map((sample) => sample.label);
	expect(new Set(labels).size).toBe(labels.length);
	for (const { result } of RESULT_SAMPLES)
		expect(showResult(result).label).toBeTruthy();
	// Every failure is among them, so each is on the development page.
	const failed = RESULT_SAMPLES.flatMap(({ result }) =>
		result.kind === 'failed' ? [result.error.name] : [],
	);
	expect(new Set<string>(failed)).toEqual(new Set(Object.keys(FAILURES)));
});
