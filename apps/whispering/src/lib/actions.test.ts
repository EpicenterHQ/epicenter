import { afterEach, describe, expect, test } from 'bun:test';
import { Ok } from '@epicenter/core/action';
import { expectErr, expectOk } from 'wellcrafted/testing';
import { createActions } from './actions';
import type { DictationView } from './dictation-view';
import { createRun } from './run';

/** The paths `textOf` was asked for. */
const asked: string[] = [];

const actions = createActions({
	toggle: async () => Ok({ recording: true, id: null }),
	cancel: async () => Ok({ cancelled: false }),
	textOf: async (path) => {
		asked.push(path);
		return path.endsWith('.txt')
			? { data: null, error: 'No transcription server is set.' }
			: Ok('hello');
	},
});
const { run } = createRun(actions);

afterEach(() => {
	asked.length = 0;
});

test('perform runs a window action and refuses an outside one, by type', () => {
	const performed: string[] = [];
	const perform: DictationView['perform'] = (name) => void performed.push(name);
	perform('copy-latest');
	// @ts-expect-error An outside action takes input, and no screen runs one.
	perform('transcribe-file');
	expect(performed).toEqual(['copy-latest', 'transcribe-file']);
});

describe('transcribe-file', () => {
	test('answers the text of the file at an absolute path', async () => {
		expect(
			expectOk(await run('transcribe-file', { path: '/Users/me/talk.m4a' })),
		).toBe('hello');
		expect(asked).toEqual(['/Users/me/talk.m4a']);
	});

	test("names Rust's reason when the file has no text", async () => {
		expect(
			expectErr(await run('transcribe-file', { path: '/Users/me/notes.txt' })),
		).toMatchObject({
			name: 'FileNotTranscribed',
			message: 'No transcription server is set.',
		});
	});

	test('refuses a relative path before transcribing anything', async () => {
		for (const path of [
			'talk.m4a',
			'./talk.m4a',
			'~/talk.m4a',
			'C:\\Users\\me\\talk.m4a',
			'',
		]) {
			expect(expectErr(await run('transcribe-file', { path }))).toMatchObject({
				name: 'NotStarted',
			});
		}
		expect(asked).toEqual([]);
	});
});
