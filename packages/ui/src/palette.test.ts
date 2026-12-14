import { expect, expectTypeOf, test } from 'bun:test';
import type { createPicker } from './picker.svelte.js';
import { type PaletteResult, mayPreselect, paletteResults } from './palette.js';

const chats = Array.from({ length: 50 }, (_, i) => ({
	id: String(i),
	title: 'Plan ' + i,
	searchText: 'Project Plan ' + i,
	href: '#/' + i,
}));
const archive = { id: 'archive', label: 'Archive chat', run() {} };
const next = { id: 'next', label: 'Next chat', navigation: true, run() {} };

test('a picker has one source and each palette result has one action', () => {
	type Chat = (typeof chats)[number];
	type Options = Parameters<typeof createPicker<Chat>>[0];
	const sources = { items: () => chats, results: () => chats, onselect() {} };
	const mixed = { id: 'both', destination: chats[0]!, command: archive };
	expectTypeOf<typeof sources extends Options ? true : false>().toEqualTypeOf<false>();
	expectTypeOf<typeof mixed extends PaletteResult<Chat> ? true : false>().toEqualTypeOf<false>();
});

test('commands cannot be crowded out by a long list, and later chats remain searchable', () => {
	const rows = paletteResults('', chats, [next, archive], 'chat-1');
	expect(rows).toHaveLength(42);
	expect(rows[0]).toMatchObject({ destination: chats[0] });
	expect(rows[3]).toMatchObject({ command: next });
	expect(rows[5]).toMatchObject({ destination: chats[3] });
	expect(
		paletteResults('49  PROJECT', chats, [archive], 'chat-1')[0],
	).toMatchObject({ destination: chats[49] });
});

test('only an explicit command search can preselect navigation and typing never selects Archive', () => {
	const first = (query: string) =>
		paletteResults(query, chats, [next, archive], 'chat-1')[0]!;
	expect(mayPreselect(first(''), '')).toBe(true);
	expect(mayPreselect(first('next'), 'next')).toBe(false);
	expect(mayPreselect(first('  > Ne'), '  > Ne')).toBe(true);
	expect(mayPreselect(first('> archive'), '> archive')).toBe(false);
	expect(paletteResults('> plan', chats, [archive], 'chat-1')).toEqual([]);
});

test('a command belongs to its target, disappears when unavailable and cannot be ambiguous', () => {
	const before = paletteResults('>', chats, [archive], 'first');
	const after = paletteResults('>', chats, [archive], 'second');
	expect(before[0]?.id).not.toBe(after[0]?.id);
	expect(
		paletteResults(
			'>',
			chats,
			[
				{ ...archive, pending: true },
				{ ...next, disabled: true },
			],
			'first',
		),
	).toEqual([]);
	expect(() => paletteResults('>', chats, [next, next], 'first')).toThrow(
		'Duplicate palette command',
	);
});

test('a prompt is safe to open from commands-only search and shares the command namespace', () => {
	const prompt = {
		id: 'day',
		label: 'Look again…',
		placeholder: 'Day',
		empty: 'No days',
		choices: () => [],
	};
	const [row] = paletteResults('> look', [], [prompt], 'task');
	expect(mayPreselect(row!, '> look')).toBe(true);
	expect(mayPreselect(row!, 'look')).toBe(false);
	expect(
		paletteResults('>', [], [{ ...prompt, pending: true }], 'task'),
	).toEqual([]);
	expect(() =>
		paletteResults('', [], [prompt, { ...archive, id: 'day' }], 'task'),
	).toThrow('Duplicate');
});
