import { expect, test } from 'bun:test';

import type {
	Listed_Serialize as Listed,
	NotRecorded,
	Step_Serialize as Recording,
} from './bindings.gen.ts';
import {
	MICROPHONE_SETTINGS,
	SERVER_SETTINGS,
	showFailure,
	type Shown,
	showResult,
	showUntranscribed,
} from './result';

test('the tone comes from the status and whether there is a problem', () => {
	const rows: [Recording, Shown['tone']][] = [
		[{ status: 'transcribing', durationMs: 1 }, 'busy'],
		[{ status: 'copied', durationMs: 1 }, 'good'],
		// Any problem makes delivered text worth reading.
		[{ status: 'pasted', durationMs: 1, problem: 'NotCleaned' }, 'warn'],
		[{ status: 'kept', durationMs: 1, problem: 'NoSpeech' }, 'warn'],
		[
			{
				status: 'failed',
				durationMs: 1,
				problem: 'NotTranscribed',
				reason: 'x',
			},
			'bad',
		],
	];
	for (const [recording, tone] of rows)
		expect(showResult(recording).tone).toBe(tone);
});

test('switching apps explains how to paste the copied transcript', () => {
	const result = showResult({
		status: 'copied',
		durationMs: 1,
		problem: 'NotPasted',
		reason: 'You switched apps. Press ⌘V to paste.',
	});
	expect(result.label).toBe('Copied to clipboard');
	expect(result.detail).toBe('You switched apps. Press ⌘V to paste.');
});

test("a recording's reason is its own as a sentence, else ours for its problem, with a fix where Settings can repair it", () => {
	const rows: [Recording, Pick<Shown, 'detail' | 'fix'>][] = [
		[
			{
				status: 'copied',
				durationMs: 1,
				problem: 'NotPasted',
				reason: 'macOS has not allowed pasting',
			},
			{ detail: 'macOS has not allowed pasting.' },
		],
		// One that already ends its sentence is left as it is.
		[
			{
				status: 'failed',
				durationMs: 1,
				problem: 'NotTranscribed',
				reason: 'Is the server up?',
			},
			{ detail: 'Is the server up?' },
		],
		// A reason is never read as anything but a message.
		[
			{
				status: 'failed',
				durationMs: 1,
				problem: 'NotTranscribed',
				reason: 'MicrophoneDisconnected',
			},
			{ detail: 'MicrophoneDisconnected.' },
		],
		[{ status: 'pasted', durationMs: 1 }, {}],
		[{ status: 'kept', durationMs: 1, problem: 'NoSpeech' }, {}],
		[
			{ status: 'kept', durationMs: 1, problem: 'NoTranscriber' },
			{ detail: 'No transcription server is set.', fix: SERVER_SETTINGS },
		],
		// The recording's own reason wins over ours, and the fix stays.
		[
			{
				status: 'failed',
				durationMs: 1,
				problem: 'NoKey',
				reason: 'The server said 401',
			},
			{ detail: 'The server said 401.', fix: SERVER_SETTINGS },
		],
	];
	for (const [recording, expected] of rows) {
		const { detail, fix } = showResult(recording);
		expect({ detail, fix }).toEqual({
			detail: undefined,
			fix: undefined,
			...expected,
		});
	}
});

test('a press that made no recording is bad, and gives its own message or the microphone ending that cut it short', () => {
	const handOver =
		'The recording could not be handed over to be transcribed (the worker stopped). Its audio is kept, and is in the list when Whispering next opens, to transcribe.';
	const rows: [NotRecorded, Pick<Shown, 'detail' | 'fix'>][] = [
		[
			{ name: 'NotStarted', message: 'Microphone access is off', ended: null },
			{ detail: 'Microphone access is off.' },
		],
		// Only a microphone that would not open offers its settings: access
		// turned off is not fixed by choosing another microphone.
		[
			{ name: 'NoMicrophone', message: 'No microphone', ended: null },
			{ detail: 'No microphone.', fix: MICROPHONE_SETTINGS },
		],
		[
			{ name: 'NotSaved', message: handOver, ended: 'DiskFull' },
			{ detail: 'Disk full. Audio kept.' },
		],
		[
			{ name: 'NotSaved', message: handOver, ended: null },
			{ detail: handOver },
		],
	];
	for (const [failure, expected] of rows) {
		const { tone, detail, fix } = showFailure(failure);
		expect(tone).toBe('bad');
		expect({ detail, fix }).toEqual({
			detail: undefined,
			fix: undefined,
			...expected,
		});
	}
});

test("a problem's own name replaces or extends its status's, and a pair the worker never writes still has words", () => {
	const rows: [Recording, string][] = [
		[
			{ status: 'copied', durationMs: 1, problem: 'NotPasted' },
			'Copied to clipboard',
		],
		[
			{ status: 'copied', durationMs: 1, problem: 'NotCleaned' },
			'Copied without cleanup',
		],
		// A note someone wrote by hand: read as it is, and never a crash.
		[
			{
				status: 'failed',
				durationMs: 1,
				problem: 'DiskFull',
				reason: 'x',
			} as Recording,
			'Could not transcribe',
		],
	];
	for (const [recording, label] of rows)
		expect(showResult(recording).label).toBe(label);
});

test('a recording with no text says what its note says, else that there is no transcript', () => {
	const listed = (note: Recording | null, audio: boolean): Listed => ({
		id: 'x',
		at: 0,
		note,
		text: '',
		audio,
	});
	expect(
		showUntranscribed(
			listed({ status: 'kept', durationMs: 1, problem: 'NoSpeech' }, true),
		)?.label,
	).toBe('No speech heard');
	expect(
		showUntranscribed({
			...listed({ status: 'transcribing', durationMs: 1 }, false),
			text: 'Previous transcript',
		})?.tone,
	).toBe('busy');
	expect(
		showUntranscribed({ ...listed(null, true), text: 'Saved' }),
	).toBeUndefined();
	// Audio without a result, and a successful result without words.
	expect(showUntranscribed(listed(null, true))).toEqual({
		tone: 'bad',
		label: 'No transcript',
	});
	expect(
		showUntranscribed(listed({ status: 'copied', durationMs: 1 }, false)),
	).toEqual({
		tone: 'bad',
		label: 'No transcript and no audio',
	});
});

test('deliberate fallback tells you where the words are without a warning', () => {
	for (const [status, label] of [
		['copied', 'Copied to clipboard'],
		['transcribed', 'Saved to History'],
	] as const) {
		const reason = 'Next action.';
		expect(showResult({ status, durationMs: 1, reason })).toEqual({
			tone: 'good',
			label,
			detail: reason,
		});
	}
});
