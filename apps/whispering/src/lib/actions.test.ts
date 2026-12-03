import {
	afterEach,
	beforeEach,
	describe,
	expect,
	mock,
	spyOn,
	test,
} from 'bun:test';
import { Ok } from '@epicenter/core/action';
import { expectErr, expectOk } from 'wellcrafted/testing';
import { createActions } from './actions';
import type { DictationView } from './dictation-view';
import { files } from './platform/files.ts';
import { createRun } from './run';

let write: ReturnType<typeof spyOn<typeof files, 'write'>>;
/** The paths `textOf` was asked for. */
const asked: string[] = [];

const actions = createActions({
	toggle: async () => Ok({ recording: true }),
	cancel: async () => Ok({ cancelled: false }),
	textOf: async (path) => {
		asked.push(path);
		return Ok('hello');
	},
});
const { run } = createRun(actions);

beforeEach(() => {
	const saved = {
		microphone: 'external-mic',
		'recordings.keepDays': 30,
		'output.sounds': true,
	};
	spyOn(files, 'readMany').mockResolvedValue(
		Ok(new Map([['settings.json', JSON.stringify(saved)]])),
	);
	write = spyOn(files, 'write').mockResolvedValue(Ok(undefined));
});

afterEach(() => {
	mock.restore();
	asked.length = 0;
});

test('perform runs a window action and refuses an outside one, by type', () => {
	const performed: string[] = [];
	const perform: DictationView['perform'] = (name) => void performed.push(name);
	perform('copy-latest');
	// @ts-expect-error An outside action takes input, and no screen runs one.
	perform('set');
	expect(performed).toEqual(['copy-latest', 'set']);
});

describe('set', () => {
	test('writes the requested settings and keeps the other saved settings', async () => {
		expect(
			expectOk(
				await run('set', {
					'output.sounds': false,
					'output.pill': false,
				}),
			),
		).toBeNull();
		expect(write.mock.calls).toHaveLength(1);
		const [path, contents] = write.mock.calls[0] ?? [];
		expect(path).toBe('settings.json');
		expect(JSON.parse(String(contents))).toMatchObject({
			'output.sounds': false,
			'output.pill': false,
			microphone: 'external-mic',
			'recordings.keepDays': 30,
		});
	});

	test('answers nothing to change for an empty input', async () => {
		expect(expectErr(await run('set', {}))).toMatchObject({
			name: 'NothingToChange',
			message: 'Nothing to change',
		});
		expect(write).not.toHaveBeenCalled();
	});

	test('refuses the whole change when it names a shortcut, and offers none', async () => {
		const error = expectErr(
			await run('set', { 'shortcut.hold': 'F5', 'output.sounds': false }),
		);
		expect(error.name).toBe('NotStarted');
		expect(error.message).toContain('"shortcut.hold" is not a key');
		expect(write).not.toHaveBeenCalled();
		expect(actions.set.description).toContain('Shortcuts screen');
		expect(
			Object.keys(actions.set.input.properties).filter((key) =>
				key.startsWith('shortcut.'),
			),
		).toEqual([]);
	});

	test('accepts null for the microphone and retention period', async () => {
		expect(
			expectOk(
				await run('set', { microphone: null, 'recordings.keepDays': null }),
			),
		).toBeNull();
		expect(write.mock.calls).toHaveLength(1);
		const [, contents] = write.mock.calls[0] ?? [];
		expect(JSON.parse(String(contents))).toMatchObject({
			microphone: null,
			'recordings.keepDays': null,
			'output.sounds': true,
		});
	});
});

describe('transcribe-file', () => {
	test('answers the text of the file at an absolute path', async () => {
		expect(
			expectOk(await run('transcribe-file', { path: '/Users/me/talk.m4a' })),
		).toBe('hello');
		expect(asked).toEqual(['/Users/me/talk.m4a']);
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
