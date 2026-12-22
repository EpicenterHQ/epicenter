import { expect, expectTypeOf, test } from 'bun:test';

import { mayPreselect, type PaletteResult, paletteResults } from './palette.js';

const chats = Array.from({ length: 50 }, (_, i) => ({
	id: String(i),
	title: 'Plan ' + i,
	searchText: 'Project Plan ' + i,
	href: '#/' + i,
}));
const archive = { id: 'archive', label: 'Archive chat', run() {} };
const next = {
	id: 'next',
	label: 'Next chat',
	preselect: true as const,
	run() {},
};

test('a palette result cannot be both a destination and a command', () => {
	type Chat = (typeof chats)[number];
	const mixed = { id: 'both', destination: chats[0]!, command: archive };
	expectTypeOf<
		typeof mixed extends PaletteResult<Chat> ? true : false
	>().toEqualTypeOf<false>();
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

test('a command link is preselected only in > search and a new address needs a fresh choice', () => {
	const link = { id: 'note', label: 'Open note', href: '#/one' } as const;
	const [row] = paletteResults('> open', [], [link], 'task');
	expect(mayPreselect(row!, '> open')).toBe(true);
	expect(mayPreselect(row!, 'open')).toBe(false);
	expect(
		paletteResults('>', [], [{ ...link, href: '#/two' }], 'task')[0]?.id,
	).not.toBe(row?.id);
	expect(
		paletteResults('>', [], [{ ...link, disabled: true }], 'task'),
	).toEqual([]);
});

test('a passage finds what the title does not, after titles and commands, and says why', () => {
	const row = (id: string, title: string, ...passages: string[]) => ({
		id,
		title,
		searchText: title,
		href: '#/' + id,
		passages: passages.map((text) => ({ by: 'You', text })),
	});
	const rows = [
		row('stripe', 'Stripe setup', 'Later: a REFUND (annual)', 'refund first'),
		row('title', 'Refund wording', 'refund'),
		row('split', 'Other', 'annual plan', 'a refund'),
	];
	const refund = { id: 'refund', label: 'Refund it', run() {} };
	const found = paletteResults('refund', rows, [refund], 's');
	expect(
		found.map((r) => r.destination?.id ?? 'command:' + r.command?.id),
	).toEqual(['title', 'command:refund', 'stripe', 'split']);
	expect(found[0]?.excerpt).toBeUndefined();
	expect(found[2]?.excerpt).toEqual({
		by: 'You',
		pieces: [
			{ text: 'Later: a ', hit: false },
			{ text: 'REFUND', hit: true },
			{ text: ' (annual)', hit: false },
		],
	});
	const ids = (query: string) =>
		paletteResults(query, rows, [], 's').map((r) => r.destination?.id);
	expect(ids('annual refund')).toEqual(['stripe']);
	expect(ids('stripe refund')).toEqual(['stripe']);
	expect(ids('(annual)')).toEqual(['stripe']);
	expect(ids('> refund')).toEqual([]);
	expect(paletteResults('', rows, [], 's').every((r) => !r.excerpt)).toBe(true);
});

test('an excerpt centres a distant match and keeps text it lowercases differently intact', () => {
	const text =
		'İ'.repeat(5) + ' word'.repeat(100) + ' needle' + ' tail'.repeat(100);
	const [found] = paletteResults(
		'needle',
		[
			{
				id: 'a',
				title: 'A',
				searchText: 'A',
				href: '#/a',
				passages: [{ text }],
			},
		],
		[],
		's',
	);
	const shown = found!.excerpt!.pieces;
	expect(shown.map((piece) => piece.hit)).toEqual([false, true, false]);
	expect(shown[0]!.text).toStartWith('…word');
	expect(shown[1]!.text).toBe('needle');
	expect(shown[2]!.text).toEndWith('…');
});

test('an excerpt shows the most telling word, some lead-in without spaces, and whole characters', () => {
	const shown = (query: string, text: string) =>
		paletteResults(
			query,
			[
				{
					id: 'a',
					title: 'A',
					searchText: 'A',
					href: '#/a',
					passages: [{ text }],
				},
			],
			[],
			's',
		)[0]!
			.excerpt!.pieces.map((piece) => piece.text)
			.join('');
	expect(
		shown('the refund', 'The plan is live. ' + 'x '.repeat(100) + 'a refund'),
	).toContain('refund');
	const lead =
		'我们昨天讨论了年度退款政策的具体措辞以及帮助页面应该怎么写才能让用户';
	expect(shown('看懂', lead + '看懂')).toBe('…' + lead.slice(-24) + '看懂');
	expect(shown('needle', 'needle ' + '😀'.repeat(100)).isWellFormed()).toBe(
		true,
	);
	expect(shown('needle', '😀'.repeat(20) + 'x needle').isWellFormed()).toBe(
		true,
	);
});
