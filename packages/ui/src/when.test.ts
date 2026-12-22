import { expect, test } from 'bun:test';

import { ago, brief, clock, moment } from './when.ts';

const now = new Date('2026-12-09T15:00:00');

test('words that are not a timestamp are left as words', () => {
	expect(moment('Yesterday')).toBeUndefined();
	expect(moment('10:12')).toBeUndefined();
	// V8 would read this as a day in 2001.
	expect(moment('Dec 3')).toBeUndefined();
});

test('an ISO string, milliseconds and a Date all name a moment', () => {
	const at = new Date('2026-12-09T10:12:00');
	expect(moment(at.toISOString())?.getTime()).toBe(at.getTime());
	expect(moment(at.getTime())?.getTime()).toBe(at.getTime());
	expect(moment(at)?.getTime()).toBe(at.getTime());
	expect(moment('2026-99-99')).toBeUndefined();
});

test('a feed says how long ago, then the date', () => {
	expect(ago(new Date('2026-12-09T14:59:50'), now)).toBe('now');
	expect(ago(new Date('2026-12-09T14:55:00'), now)).toBe('5m');
	expect(ago(new Date('2026-12-09T12:00:00'), now)).toBe('3h');
	expect(ago(new Date('2026-12-07T15:00:00'), now)).toBe('2d');
	expect(ago(new Date('2026-11-01T15:00:00'), now)).toBe(
		new Date('2026-11-01T15:00:00').toLocaleDateString(undefined, {
			month: 'short',
			day: 'numeric',
		}),
	);
});

test('a conversation shows the time alone only today', () => {
	const time = (at: Date) =>
		at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
	const today = new Date('2026-12-09T10:12:00');
	const monday = new Date('2026-12-07T10:12:00');
	const old = new Date('2025-03-02T10:12:00');
	expect(clock(today, now)).toBe(time(today));
	expect(clock(monday, now)).toBe(
		`${monday.toLocaleDateString(undefined, { weekday: 'short' })} ${time(monday)}`,
	);
	expect(clock(old, now)).toContain('2025');
});

test("a row's corner names the same days as a conversation, with the time only today", () => {
	const time = (at: Date) =>
		at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
	const today = new Date('2026-12-09T10:12:00');
	const monday = new Date('2026-12-07T10:12:00');
	const lastMonth = new Date('2026-11-01T10:12:00');
	const old = new Date('2025-03-02T10:12:00');
	expect(brief(today, now)).toBe(time(today));
	expect(brief(monday, now)).toBe(
		monday.toLocaleDateString(undefined, { weekday: 'short' }),
	);
	expect(brief(lastMonth, now)).toBe(
		lastMonth.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
	);
	expect(brief(old, now)).toContain('2025');
	for (const at of [today, monday, lastMonth, old])
		expect(clock(at, now).startsWith(brief(at, now))).toBe(true);
});
