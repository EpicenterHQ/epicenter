import { expect, test } from 'bun:test';
import type { Recording } from './platform/notes.ts';
import { resultOf, showOutcome, showResult } from './take-result';

const SETTINGS = {
	label: 'Set up transcription',
	href: '/settings/transcription',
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
	expect(
		tone({
			status: 'copied',
			durationMs,
			problem: 'TextNotSaved',
			reason: 'x',
		}),
	).toBe('warn');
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

test('text that went out while its note could not be written says which text the note lacks', () => {
	const unsaved = {
		status: 'pasted',
		durationMs: 1,
		reason: 'Disk full',
	} as const;
	expect(showResult({ ...unsaved, problem: 'TextNotSaved' } as const)).toEqual({
		tone: 'warn',
		label: 'Pasted, not saved',
		detail: 'Disk full.',
	});
	expect(
		showResult({ ...unsaved, problem: 'CleanedNotSaved' } as const).label,
	).toBe('Pasted, cleanup not saved');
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
				ended: 'MicrophoneStopped',
			}),
		).toMatchObject({ detail: 'Microphone stopped. Audio kept.' });
	// Any other failure gives its own reason, which explains its label.
	expect(
		showOutcome({
			failure: { name: 'RecordingNotStopped', message: 'It hung' },
			ended: 'MicrophoneStopped',
		}).detail,
	).toBe('It hung.');
});
