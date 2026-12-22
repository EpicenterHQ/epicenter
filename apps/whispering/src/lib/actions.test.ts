import { expect, test } from 'bun:test';

import { copyCommands, recordingCommands } from './actions.ts';
import type { WindowPress } from './bindings.gen.ts';
import type { Listed } from './result.ts';

test('a delayed Stop or Cancel carries the displayed ID even after another start', () => {
	const sent: WindowPress[] = [];
	const press = (intent: WindowPress) => sent.push(intent);
	const idle = recordingCommands({ kind: 'idle' }, press);
	const live = recordingCommands(
		{ kind: 'listening', id: 'old', startedAt: 0, level: 0, silent: false },
		press,
	);
	expect(recordingCommands({ kind: 'opening' }, press)).toEqual({});
	expect(recordingCommands({ kind: 'closing' }, press)).toEqual({});
	idle.start?.run();
	live.stop?.run();
	live.cancel?.run();
	expect(sent).toEqual([
		{ kind: 'start' },
		{ kind: 'stop', id: 'old' },
		{ kind: 'cancel', id: 'old' },
	]);
});

const first: Listed = {
	id: 'a',
	at: 1,
	audio: true,
	text: 'Hello.',
	note: { status: 'copied', durationMs: 123, original: 'hello' },
};
const second: Listed = { ...first, id: 'b', text: 'Bye.', note: null };

test('only Copy latest resolves the newest recording when pressed', async () => {
	const written: string[] = [];
	let newest = first;
	const copy = copyCommands(
		(text) => {
			written.push(text);
		},
		() => {
			written.push(newest.text);
		},
	);
	const latest = copy.latest;
	const row = copy.text(first);
	const original = copy.original(first);
	newest = second;
	await row.run();
	await original?.run();
	await copy.text(first, 'Hell').run();
	await latest.run();
	expect(written).toEqual(['Hello.', 'hello', 'Hell', 'Bye.']);
	expect(copy.original(second)).toBeUndefined();
	expect(row.id).not.toBe(copy.text(second).id);
});

test('copy excludes unavailable words and keeps checked transcripts in displayed order', async () => {
	const written: string[] = [];
	const copy = copyCommands(
		(text, what) => {
			written.push(text, what);
		},
		() => {},
	);
	const waiting: Listed = {
		...first,
		id: 'c',
		note: { status: 'transcribing', durationMs: 123 },
	};
	const empty = { ...second, id: 'd', text: '' };
	expect(copy.text(waiting, 'stale').disabled).toBe(true);
	expect(copy.text(empty).disabled).toBe(true);
	expect(copy.selected([empty, waiting]).disabled).toBe(true);
	const selected = copy.selected([second, empty, waiting, first]);
	expect(copy.selected([first]).label).toBe('Copy 1 transcript');
	expect(copy.selected([first, second]).label).toBe('Copy 2 transcripts');
	expect(selected.label).toBe('Copy 2 of 4 transcripts');
	await selected.run();
	expect(written).toEqual(['Bye.\n\nHello.', '2 of 4 transcripts']);
});

test('an empty edited transcript still has its own copyable original', async () => {
	const written: string[] = [];
	const copy = copyCommands(
		(text) => {
			written.push(text);
		},
		() => {},
	);
	const edited = { ...first, text: '' };
	expect(copy.text(edited).disabled).toBe(true);
	const selection = copy.text(edited, 'ell');
	expect(selection.disabled).toBe(false);
	await selection.run();
	await copy.original(edited)?.run();
	expect(written).toEqual(['ell', 'hello']);
});
