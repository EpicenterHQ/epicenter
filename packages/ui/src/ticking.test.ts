import { expect, test } from 'bun:test';

import { tick, tickKey, type Ticks } from './ticking.ts';

const order = ['a', 'b', 'c', 'd', 'e'];
const none: Ticks = { ticked: new Set() };
const values = (ticks: Ticks | undefined) => [...(ticks?.ticked ?? [])].sort();

test('x ticks the row the keyboard is on, and x again unticks it', () => {
	const once = tickKey(none, 'x', 'b', order);
	expect(values(once)).toEqual(['b']);
	expect(values(tickKey(once!, 'x', 'b', order))).toEqual([]);
});

test('x leaves a row that cannot be ticked, and a list with no cursor, to the app', () => {
	expect(tickKey(none, 'x', 'heading', order)).toBeUndefined();
	expect(tickKey(none, 'x', undefined, order)).toBeUndefined();
});

test('a shift-click ticks every row from the last one ticked to this one, in either direction', () => {
	const down = tick(tick(none, 'b', order), 'd', order, true);
	expect(values(down)).toEqual(['b', 'c', 'd']);
	const up = tick(tick(none, 'd', order), 'a', order, true);
	expect(values(up)).toEqual(['a', 'b', 'c', 'd']);
});

test('a shift-click on a ticked row unticks the range', () => {
	const all: Ticks = { ticked: new Set(order), anchor: 'a' };
	expect(values(tick(all, 'c', order, true))).toEqual(['d', 'e']);
});

test('a shift-click with nothing ticked before it ticks only that row', () => {
	expect(values(tick(none, 'c', order, true))).toEqual(['c']);
});

test('a shift-click whose anchor has left the list ticks only that row', () => {
	expect(
		values(
			tick({ ticked: new Set(['gone']), anchor: 'gone' }, 'c', order, true),
		),
	).toEqual(['c', 'gone']);
});

test("Escape unticks everything, and is the app's when nothing is ticked", () => {
	expect(
		values(
			tickKey(
				{ ticked: new Set(['a', 'e']), anchor: 'e' },
				'Escape',
				'a',
				order,
			),
		),
	).toEqual([]);
	expect(tickKey(none, 'Escape', 'a', order)).toBeUndefined();
});

test('ticking never changes the set it was given', () => {
	const before = new Set(['a']);
	tick({ ticked: before, anchor: 'a' }, 'c', order, true);
	expect([...before]).toEqual(['a']);
});
