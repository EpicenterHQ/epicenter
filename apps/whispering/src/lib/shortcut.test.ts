import { expect, test } from 'bun:test';

import { shortcutKeys, shortcutLabel, shortcutOf } from './shortcut';

const press = (
	code: string,
	held: Partial<
		Record<'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey', boolean>
	> = {},
) => ({
	code,
	metaKey: false,
	ctrlKey: false,
	altKey: false,
	shiftKey: false,
	...held,
});

test('a key with modifiers is a shortcut, modifiers first; modifiers alone, a plain key, or keys lost to typing are not', () => {
	const rows: [ReturnType<typeof press>, string | undefined][] = [
		[press('KeyD', { metaKey: true, shiftKey: true }), 'Shift+Command+KeyD'],
		[press('Space', { altKey: true }), 'Alt+Space'],
		// A function key needs no modifier.
		[press('F5'), 'F5'],
		[press('ShiftLeft', { shiftKey: true }), undefined],
		[press('MetaRight', { metaKey: true }), undefined],
		[press('KeyD'), undefined],
		// A capital A, a Shift+Space, and Option+E, which types an accent on a Mac.
		[press('KeyA', { shiftKey: true }), undefined],
		[press('Space', { shiftKey: true }), undefined],
		[press('KeyE', { altKey: true }), undefined],
		[press('KeyE', { altKey: true, ctrlKey: true }), 'Control+Alt+KeyE'],
	];
	for (const [event, shortcut] of rows)
		expect(shortcutOf(event)).toBe(shortcut);
});

test('a Mac reads symbols with a word standing apart, and elsewhere the keys are named and joined', () => {
	const rows: [string, boolean, string][] = [
		['CommandOrControl+Shift+Semicolon', true, '⌘⇧;'],
		['Alt+Space', true, '⌥ Space'],
		['Shift+Command+KeyD', true, '⇧⌘D'],
		['CommandOrControl+Shift+Semicolon', false, 'Ctrl+Shift+;'],
		['Alt+Digit1', false, 'Alt+1'],
	];
	for (const [keys, mac, label] of rows)
		expect(shortcutLabel(keys, mac)).toBe(label);
});

test('the recorder groups the configured keys without splitting key names', () => {
	expect(shortcutKeys('CommandOrControl+Shift+Space', true)).toEqual([
		'⌘',
		'⇧',
		'Space',
	]);
	expect(shortcutKeys('Control+KeyA', false)).toEqual(['Ctrl', 'A']);
	expect(shortcutKeys('', false)).toEqual([]);
});
