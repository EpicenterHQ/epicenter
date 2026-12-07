import { expect, test } from 'bun:test';
import { type Recording, showFailure, showResult } from './take-result';

const SETTINGS = {
	label: 'Set up transcription',
	href: '/settings#transcription',
};

test('the tone comes from the status and whether there is a problem', () => {
	const tone = (recording: Parameters<typeof showResult>[0]) =>
		showResult(recording).tone;
	const durationMs = 1000;
	expect(tone({ status: 'transcribing', durationMs })).toBe('busy');
	expect(tone({ status: 'cleaning', durationMs })).toBe('busy');
	expect(tone({ status: 'pasted', durationMs })).toBe('good');
	expect(tone({ status: 'copied', durationMs })).toBe('good');
	// Any problem makes delivered text worth reading, whichever it is.
	for (const problem of ['NotCleaned', 'MicrophoneStopped'] as const) {
		expect(tone({ status: 'pasted', durationMs, problem })).toBe('warn');
		expect(tone({ status: 'copied', durationMs, problem })).toBe('warn');
	}
	for (const problem of ['NoSpeech', 'NoTranscriber', 'DiskFull'] as const)
		expect(tone({ status: 'kept', durationMs, problem })).toBe('warn');
	for (const problem of ['NotTranscribed', 'NoKey', 'NotCopied'] as const)
		expect(tone({ status: 'failed', durationMs, problem, reason: 'x' })).toBe(
			'bad',
		);
});

test("a recording's own reason is the one shown, as a sentence", () => {
	expect(
		showResult({
			status: 'copied',
			durationMs: 1,
			problem: 'NotPasted',
			reason: 'macOS has not allowed pasting',
		}),
	).toEqual({
		tone: 'warn',
		label: 'Copied, not pasted',
		detail: 'macOS has not allowed pasting.',
	});
	// One that already ends its sentence is left as it is.
	expect(
		showResult({
			status: 'failed',
			durationMs: 1,
			problem: 'NotTranscribed',
			reason: 'Is the server up?',
		}).detail,
	).toBe('Is the server up?');
	// A reason is never read as anything but a message.
	expect(
		showResult({
			status: 'failed',
			durationMs: 1,
			problem: 'NotTranscribed',
			reason: 'deviceDisconnected',
		}).detail,
	).toBe('deviceDisconnected.');
});

test('a problem with no reason of its own gets ours, or none', () => {
	const detail = (recording: Recording) => showResult(recording).detail;
	expect(detail({ status: 'pasted', durationMs: 1 })).toBeUndefined();
	expect(
		detail({ status: 'kept', durationMs: 1, problem: 'NoSpeech' }),
	).toBeUndefined();
	expect(
		detail({ status: 'kept', durationMs: 1, problem: 'Interrupted' }),
	).toBe('Whispering closed before it finished.');
	expect(
		showResult({ status: 'kept', durationMs: 1, problem: 'NoTranscriber' }),
	).toEqual({
		tone: 'warn',
		label: 'Recording kept, no text',
		detail: 'No transcription server is set.',
		fix: SETTINGS,
	});
});

test('a recording the microphone ended says where its text went, and why it ended', () => {
	expect(
		showResult({
			status: 'pasted',
			durationMs: 1,
			problem: 'MicrophoneDisconnected',
		}),
	).toEqual({
		tone: 'warn',
		label: 'Pasted',
		detail: 'Microphone disconnected. Audio kept.',
	});
	expect(
		showResult({ status: 'kept', durationMs: 1, problem: 'DiskFull' }),
	).toEqual({
		tone: 'warn',
		label: 'Recording kept, no text',
		detail: 'Disk full. Audio kept.',
	});
});

test('a transcription failure Settings can repair names what is missing and links there', () => {
	expect(
		showResult({
			status: 'failed',
			durationMs: 1,
			problem: 'NoKey',
			reason: 'The server said 401',
		}),
	).toEqual({
		tone: 'bad',
		label: 'Needs a key',
		detail: 'The server said 401.',
		fix: SETTINGS,
	});
	expect(
		showResult({
			status: 'failed',
			durationMs: 1,
			problem: 'NotTranscribed',
			reason: 'The server said 500',
		}).fix,
	).toBeUndefined();
});

test('a take that made no recording is bad, named for the step, and gives its own message', () => {
	expect(
		showFailure({
			name: 'NotStarted',
			message: 'Microphone access is off',
			ended: null,
		}),
	).toEqual({
		tone: 'bad',
		label: 'Could not start recording',
		detail: 'Microphone access is off.',
	});
});

test('a microphone that would not open offers its settings', () => {
	const failure = { message: 'No microphone', ended: null };
	expect(showFailure({ name: 'NoMicrophone', ...failure }).fix).toEqual({
		label: 'Open settings',
		href: '/settings#microphone',
	});
	// Access turned off is not fixed by choosing another microphone.
	expect(showFailure({ name: 'NotStarted', ...failure }).fix).toBeUndefined();
});

test('a recording the microphone cut short and could not save says the microphone, not the note', () => {
	const failure = {
		name: 'NotSaved',
		message: 'the note could not be written',
	} as const;
	expect(showFailure({ ...failure, ended: 'DiskFull' })).toMatchObject({
		detail: 'Disk full. Audio kept.',
	});
	// With no such ending, the failure gives its own reason.
	expect(showFailure({ ...failure, ended: null }).detail).toBe(
		'the note could not be written.',
	);
});

test('each status and problem has its name, and a pair the worker never writes still has words', () => {
	const label = (status: Recording['status'], problem?: Recording['problem']) =>
		showResult({ status, durationMs: 1, problem, reason: 'x' } as Recording)
			.label;
	expect(label('transcribing')).toBe('Transcribing');
	expect(label('cleaning')).toBe('Cleaning up');
	expect(label('pasted')).toBe('Pasted');
	expect(label('copied')).toBe('Copied');
	expect(label('pasted', 'NotCleaned')).toBe('Pasted without cleanup');
	expect(label('copied', 'NotCleaned')).toBe('Copied without cleanup');
	expect(label('copied', 'NotPasted')).toBe('Copied, not pasted');
	expect(label('kept', 'NoSpeech')).toBe('No speech heard');
	expect(label('kept', 'Interrupted')).toBe('Interrupted');
	expect(label('failed', 'NotTranscribed')).toBe('Could not transcribe');
	expect(label('failed', 'NoKey')).toBe('Needs a key');
	expect(label('failed', 'NoModel')).toBe('Needs a model');
	expect(label('failed', 'NotCopied')).toBe('Saved, not copied');
	// A note someone wrote by hand: read as it is, and never a crash.
	expect(label('failed', 'DiskFull')).toBe('Could not transcribe');
	expect(label('kept', 'NotCleaned')).toBe(
		'Recording kept, no text without cleanup',
	);
});
