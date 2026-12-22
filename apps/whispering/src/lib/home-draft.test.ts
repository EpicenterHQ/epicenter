import { expect, test } from 'bun:test';

import { afterConfirmation } from './home-draft.ts';

const original = { home: 'https://home.example', revision: '1', text: 'A' };
const draft = { original, text: 'B' };
const current = { ...original, revision: '2', text: 'B' };

test('refresh after a lost reply clears only matching text from the same home', () => {
	expect(afterConfirmation(draft, current)).toBeUndefined();
	expect(
		afterConfirmation(draft, { ...current, home: 'https://other.example' }),
	).toBe(draft);
	expect(afterConfirmation(draft, { ...current, text: 'C' })).toBe(draft);
});

test('later edits inherit a confirmed revision only for the submitted draft', () => {
	const later = { original, text: 'C' };
	expect(afterConfirmation(later, current)).toBe(later);
	expect(afterConfirmation(later, current, { ...original, text: 'B' })).toEqual(
		{ original: current, text: 'C' },
	);
});
