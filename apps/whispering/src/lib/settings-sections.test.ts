import { expect, test } from 'bun:test';
import {
	SETTINGS_SECTIONS,
	sectionHref,
	sectionInView,
	sectionOf,
} from './settings-sections';

test("a section's address names it, and nothing else does", () => {
	for (const { id } of SETTINGS_SECTIONS)
		expect(sectionOf(new URL(sectionHref(id), 'http://app').hash)).toBe(id);
	expect(sectionOf('')).toBeUndefined();
	expect(sectionOf('#nowhere')).toBeUndefined();
	expect(sectionOf('microphone')).toBeUndefined();
});

test('the section being read is the last whose top has reached the line', () => {
	// Above the first section, it is still the first.
	expect(sectionInView([150, 600, 900], 96, false)).toBe(0);
	expect(sectionInView([-200, 400, 700], 96, false)).toBe(0);
	// A section just scrolled to, sitting on the line, is the one.
	expect(sectionInView([-500, 96, 400], 96, false)).toBe(1);
	expect(sectionInView([-500, 97, 400], 96, false)).toBe(0);
	expect(sectionInView([-900, -300, 24], 96, false)).toBe(2);
});

test('at the end of the page it is the last section, wherever its top is', () => {
	expect(sectionInView([-900, -300, 300], 96, true)).toBe(2);
});
