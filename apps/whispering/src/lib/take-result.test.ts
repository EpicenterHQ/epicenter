import { expect, test } from 'bun:test';
import { showResult, type TakeFailure, type TakeResult } from './take-result';

const SETTINGS = {
	label: 'Set up transcription',
	href: '/settings/transcription',
};

const failed = (error: TakeFailure): TakeResult => ({ kind: 'failed', error });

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

test('a paste that did not land says the text is copied, and every reason', () => {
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
	).toBe(
		'macOS has not allowed pasting. Not cleaned up: It took too long. The recording holds the text before cleanup: The disk is full.',
	);
});

test('a take the microphone ended says so, however it went on', () => {
	const kept = 'The microphone was disconnected. What was recorded is kept.';
	expect(
		showResult({
			kind: 'delivered',
			to: 'cursor',
			ended: 'deviceDisconnected',
		}),
	).toEqual({ tone: 'warn', label: 'Pasted', detail: kept });
	expect(
		showResult({
			kind: 'transcribing',
			cleaning: false,
			ended: 'deviceDisconnected',
		}),
	).toEqual({ tone: 'busy', label: 'Transcribing', detail: kept });
	expect(
		showResult({
			...failed({ name: 'NoSpeech', message: 'No speech was heard.' }),
			ended: 'storageFailed',
		}).detail,
	).toBe('The disk could not take any more audio. What was recorded is kept.');
});

test('no speech is a note with nothing more to read', () => {
	expect(
		showResult(failed({ name: 'NoSpeech', message: 'No speech was heard.' })),
	).toEqual({ tone: 'note', label: 'No speech heard' });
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

test('every other failure is named by its step, with its own message', () => {
	const labels = {
		RecordingNotStarted: 'Could not start recording',
		RecordingNotFinished: 'Could not finish the recording',
		RecordingNotStopped: 'Could not stop the recording',
		RecordingNotSaved: 'Could not save the recording',
		RecordingNotDeleted: 'Could not throw the recording away',
		TranscriptNotSaved: 'Could not save the transcript',
		TranscriptNotCopied: 'Could not copy the transcript',
	} as const;
	for (const [name, label] of Object.entries(labels)) {
		const error = { name, message: 'It broke', fix: undefined } as TakeFailure;
		expect(showResult(failed(error))).toEqual({
			tone: 'bad',
			label,
			detail: 'It broke.',
		});
	}
});

test('a microphone that would not open offers its settings', () => {
	const fix = { label: 'Open settings', href: '/settings/microphone' };
	expect(
		showResult(
			failed({ name: 'RecordingNotStarted', message: 'No microphone', fix }),
		).fix,
	).toEqual(fix);
});
