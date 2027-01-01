import { expect, test } from 'bun:test';

import { paletteResults } from './palette.js';

const archive = { id: 'archive:1', label: 'Archive', run() {} };
const groups = [
	{ label: 'Mail', commands: [archive] },
	{ label: 'Views', commands: [{ id: 'inbox', label: 'Inbox', href: '#/' }] },
] as const;

test('filter only labels; retain the original commands and group order', () => {
	expect(paletteResults(groups, '').map((r) => r.id)).toEqual([
		'archive:1',
		'inbox',
	]);
	expect(paletteResults(groups, ' CHI ')[0]?.command).toBe(archive);
	expect(paletteResults(groups, 'Mail')).toEqual([]);
	expect(paletteResults(groups, '>')).toEqual([]);
});

test('an ambiguous target is rejected even when filtered out', () => {
	expect(() =>
		paletteResults(
			[...groups, { label: 'Other', commands: [archive] }],
			'Inbox',
		),
	).toThrow('Duplicate palette command: archive:1');
});
