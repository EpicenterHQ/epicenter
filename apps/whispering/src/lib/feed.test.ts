import { describe, expect, test } from 'bun:test';
import {
	dayLabel,
	excerpt,
	formatDuration,
	groupByDay,
	isRecording,
	matches,
	savedTextRow,
	searchHistory,
	usage,
} from './feed';

test('matches needs every word, in any order and case', () => {
	expect(matches('Tell Sam I will be late', 'sam LATE')).toBe(true);
	expect(matches('Tell Sam I will be late', 'sam early')).toBe(false);
	expect(matches('anything', '  ')).toBe(true);
});

describe('dayLabel', () => {
	const now = new Date(2026, 10, 19, 9);
	test('adds the year only for another year', () => {
		expect(dayLabel(new Date(2026, 10, 10), now)).not.toContain('2026');
		expect(dayLabel(new Date(2025, 10, 10), now)).toContain('2025');
	});
});

test('groupByDay keeps runs of one day in the order given', () => {
	const now = new Date(2026, 10, 19, 12);
	const items = [
		new Date(2026, 10, 19, 11).getTime(),
		new Date(2026, 10, 19, 8).getTime(),
		new Date(2026, 10, 18, 20).getTime(),
		null,
	];
	const groups = groupByDay(
		items.map((at) => ({ at })),
		now,
	);
	expect(groups.map((g) => [g.label, g.items.length])).toEqual([
		['Today', 2],
		['Yesterday', 1],
		['Unknown date', 1],
	]);
});

test('formatDuration', () => {
	expect(formatDuration(42_000)).toBe('0:42');
	expect(formatDuration(725_000)).toBe('12:05');
	expect(formatDuration(3_725_000)).toBe('1:02:05');
});

describe('excerpt', () => {
	const text =
		'The quarterly numbers look fine, but we should move the launch to the week after the holidays.';

	test('starts at the beginning with no query', () => {
		expect(excerpt(text, '', 20)).toEqual([
			{ text: 'The quarterly…', hit: false },
		]);
	});

	test('centres on the first searched word and marks every one', () => {
		const parts = excerpt(text, 'launch week', 40);
		expect(parts.map((part) => part.text).join('')).toBe(
			'…move the launch to the week after the…',
		);
		expect(parts.filter((part) => part.hit).map((part) => part.text)).toEqual([
			'launch',
			'week',
		]);
	});

	test('shows a text that fits from its start, whatever it matched', () => {
		expect(
			excerpt(text, 'holidays', 200)
				.map((part) => part.text)
				.join(''),
		).toBe(text);
	});

	test('marks a match whatever its case', () => {
		expect(excerpt('Call Dana', 'dana').at(-1)).toEqual({
			text: 'Dana',
			hit: true,
		});
	});
});

describe('usage', () => {
	test('counts days, words, and the pace of recordings with text and a length', () => {
		const day = new Date(2026, 4, 1, 9).getTime();
		expect(
			usage([
				{
					at: day,
					note: { durationMs: 30_000 },
					text: 'one two three four five',
				},
				{
					at: new Date(2026, 4, 1, 17).getTime(),
					note: { durationMs: 30_000 },
					text: ' six  seven ',
				},
				{
					at: new Date(2026, 4, 2).getTime(),
					note: null,
					text: 'eight',
				},
				{ at: null, note: { durationMs: 60_000 }, text: '' },
			]),
		).toEqual({ days: 2, words: 8, wordsPerMinute: 7 });
	});

	test('has no pace before any recording has text and a length', () => {
		expect(usage([])).toEqual({ days: 0, words: 0, wordsPerMinute: undefined });
	});
});

test('a saved passage has its own row, time and matches after its recording is removed', () => {
	const original = { id: 'one', text: 'A note. The first draft.' };
	const copy = savedTextRow({
		id: 'one',
		version: 'original',
		body: 'The first draft.',
		at: 3,
		recordedAt: 1,
	});
	expect(copy.id).not.toBe(original.id);
	expect(copy.at).toBe(3);
	expect(isRecording(copy)).toBe(false);
	expect(searchHistory([original], 'draft')).toEqual([original]);
	expect(searchHistory([copy], 'draft')).toEqual([copy]);
	expect(searchHistory([copy], 'note')).toEqual([]);
	expect(searchHistory([copy], '  ')).toEqual([copy]);
});
