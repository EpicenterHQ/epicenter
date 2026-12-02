import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	mock,
	spyOn,
	test,
} from 'bun:test';
import { Ok } from '@epicenter/app/action';
import { expectErr, expectOk } from 'wellcrafted/testing';
import type { ActionName } from './actions';
import type { files as platformFiles } from './platform';
import { createRun } from './run';

let run: ReturnType<typeof createRun<ActionName>>['run'];
let files: typeof platformFiles;
let write: ReturnType<typeof spyOn<typeof files, 'write'>>;

beforeAll(async () => {
	// The browser adapter asks for persistent storage when the module loads.
	const storage = Object.getOwnPropertyDescriptor(navigator, 'storage');
	Object.defineProperty(navigator, 'storage', {
		configurable: true,
		value: { persist: async () => false },
	});
	try {
		({ files } = await import('./platform'));
		const { createActions } = await import('./actions');
		({ run } = createRun(
			createActions({
				toggle: async () => Ok({ recording: true }),
				cancel: async () => Ok({ cancelled: false }),
				setHandsFree: async () => Ok({ listening: false }),
				handsFree: () => ({ kind: 'off' }),
			}),
		));
	} finally {
		if (storage) Object.defineProperty(navigator, 'storage', storage);
		else Reflect.deleteProperty(navigator, 'storage');
	}
});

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

afterEach(() => mock.restore());

describe('set', () => {
	test('writes the requested settings and keeps the other saved settings', async () => {
		expect(
			expectOk(
				await run('set', {
					'output.sounds': false,
					'shortcut.toggle': 'CommandOrControl+Shift+KeyD',
				}),
			),
		).toBeNull();
		expect(write.mock.calls).toHaveLength(1);
		const [path, contents] = write.mock.calls[0] ?? [];
		expect(path).toBe('settings.json');
		expect(JSON.parse(String(contents))).toMatchObject({
			'output.sounds': false,
			'shortcut.toggle': 'CommandOrControl+Shift+KeyD',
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

	test('refuses the whole change when a shortcut would be lost to typing', async () => {
		expect(
			expectErr(
				await run('set', {
					'shortcut.hold': 'Alt+KeyE',
					'output.sounds': false,
				}),
			),
		).toMatchObject({ name: 'InvalidShortcut', key: 'shortcut.hold' });
		expect(write).not.toHaveBeenCalled();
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
