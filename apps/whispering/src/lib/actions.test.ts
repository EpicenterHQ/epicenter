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
import { commands } from './platform/bindings.gen.ts';
import { DEFAULTS } from './platform/settings.ts';
import { createRun } from './run';

let update: ReturnType<typeof spyOn<typeof commands, 'settingsUpdate'>>;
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
	// Rust merges the change into the file and answers what it wrote.
	update = spyOn(commands, 'settingsUpdate').mockImplementation(
		async (change) => ({ data: { ...DEFAULTS, ...change }, error: null }),
	);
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
	test('hands Rust the requested settings and no others', async () => {
		const change = { 'output.sounds': false, 'output.pill': false };
		expect(expectOk(await run('set', change))).toBeNull();
		expect(update.mock.calls).toEqual([[change]]);
	});

	test('answers nothing to change for an empty input', async () => {
		expect(expectErr(await run('set', {}))).toMatchObject({
			name: 'NothingToChange',
			message: 'Nothing to change',
		});
		expect(update).not.toHaveBeenCalled();
	});

	test('refuses the whole change when it names a shortcut, and offers none', async () => {
		const error = expectErr(
			await run('set', { 'shortcut.hold': 'F5', 'output.sounds': false }),
		);
		expect(error.name).toBe('NotStarted');
		expect(error.message).toContain('"shortcut.hold" is not a key');
		expect(update).not.toHaveBeenCalled();
		expect(actions.set.description).toContain('Shortcuts screen');
		expect(
			Object.keys(actions.set.input.properties).filter((key) =>
				key.startsWith('shortcut.'),
			),
		).toEqual([]);
	});

	test('accepts null for the microphone and retention period', async () => {
		const change = { microphone: null, 'recordings.keepDays': null };
		expect(expectOk(await run('set', change))).toBeNull();
		expect(update.mock.calls).toEqual([[change]]);
	});

	// The input's schema is generated from Rust's `Settings`; this is what
	// shows it is one a call is really checked by.
	test('refuses a value its setting cannot hold, before Rust is asked', async () => {
		for (const change of [
			{ 'recordings.keepDays': 0 },
			{ 'recordings.keepDays': 1.5 },
			{ 'transcription.provider': 'cloud' },
			{ 'output.paste': 'yes' },
			{ 'output.sound': true },
		]) {
			expect(expectErr(await run('set', change)).name).toBe('NotStarted');
		}
		expect(update).not.toHaveBeenCalled();
		expect(actions.set.input.properties['output.paste']).toMatchObject({
			type: 'boolean',
			default: false,
			description:
				'Paste the finished transcript at the cursor after copying it.',
		});
	});

	test('answers what Rust says when the change is not written', async () => {
		update.mockResolvedValue({
			data: null,
			error: 'settings.json could not be saved: the disk is full',
		});
		expect(expectErr(await run('set', { 'output.pill': false }))).toEqual({
			name: 'WriteFailed',
			message: 'settings.json could not be saved: the disk is full',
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
