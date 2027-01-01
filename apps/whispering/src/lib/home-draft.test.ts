import { expect, test } from 'bun:test';

import { afterSave, parseDraft } from './home-draft.ts';

test('pre-Records personal drafts retain their original text only for the right host', () => {
	const home = 'https://home.example';
	const raw = JSON.stringify({
		original: { home, revision: '1', text: 'A' },
		text: 'B',
	});
	expect(parseDraft(raw, home)).toEqual({ base: 'A', text: 'B' });
	expect(() => parseDraft(raw, 'https://other.example')).toThrow();
	expect(() => parseDraft(raw)).toThrow();
});

test('a confirmed save preserves later edits, including empty and deleted values', () => {
	expect(afterSave({ base: 'A', text: 'B' }, 'B')).toBeUndefined();
	expect(afterSave({ base: 'A', text: 'C' }, 'B')).toEqual({
		base: 'B',
		text: 'C',
	});
	expect(afterSave(parseDraft('{"base":"A","text":null}'), '')).toEqual({
		base: '',
		text: null,
	});
});
