import { expect, test } from 'bun:test';

import { Ok } from 'wellcrafted/result';

import { type FieldValues, isMarkdown, stringify } from './markdown-api.js';
import { collection, reconcile } from './record-api.js';
import type { SourceStore } from './record-store.js';

const note = (body: string, fields: FieldValues = {}) => ({ body, fields });

function memory(files = new Map<string, string>()) {
	const store: SourceStore = {
		async get(key) {
			return files.get(key) ?? null;
		},
		async entries() {
			return [...files];
		},
		async apply(key, { base, next }) {
			const current = files.get(key) ?? null;
			if (current !== base && current !== next) return { ok: false, current };
			if (next === null) files.delete(key);
			else files.set(key, next);
			return { ok: true };
		},
	};
	return { files, store, notes: collection(store) };
}

test('missing, empty and unreadable records stay distinct in a complete snapshot', async () => {
	const { notes, files } = memory();
	files.set('empty', '');
	files.set('bad', '---\nx: no\n---\nTea');
	files.set('duplicate', '---\nx: 1\nx: 2\n---\n');
	files.set('overflow', '---\nx: [1e999]\n---\n');
	expect(await notes.get('missing')).toEqual(Ok(null));
	expect(await notes.get('empty')).toEqual(Ok(note('')));
	expect((await notes.entries()).error).toMatchObject({
		name: 'InvalidRecord',
		key: 'bad',
	});
	for (const key of ['bad', 'duplicate', 'overflow']) {
		expect((await notes.get(key)).error?.name).toBe('InvalidRecord');
		expect(
			(await notes.write(key, { base: null, next: note('overwrite') })).error
				?.name,
		).toBe('InvalidRecord');
		expect(files.has(key)).toBe(true);
	}
});

test('a failed or duplicate snapshot never becomes an empty library', async () => {
	const { notes, store } = memory();
	store.entries = async () => [
		['k', 'a'],
		['k', 'b'],
	];
	expect((await notes.entries()).error?.name).toBe('ReadFailed');
	store.entries = async () => {
		throw Error('offline');
	};
	store.get = async () => {
		throw Error('offline');
	};
	expect((await notes.entries()).error?.name).toBe('ReadFailed');
	expect((await notes.get('k')).error?.name).toBe('ReadFailed');
	expect(
		(await notes.write('k', { base: null, next: note('') })).error?.name,
	).toBe('ReadFailed');
});

test('valid JSON survives a round trip and malformed edits stay out of the store', async () => {
	const { notes, files } = memory();
	const value = note('---\n', {
		['__proto__']: null,
		constructor: [2],
		body: 'field',
	});
	expect(await notes.write('k', { base: null, next: value })).toEqual(Ok(null));
	expect(await notes.get('k')).toEqual(Ok(value));
	for (const invalid of [
		note('x', { value: [Infinity] }),
		note('bad\0text'),
		note('é'.repeat(131073)),
		note('\ud800'),
		note('', { 'not a key': true }),
	]) {
		expect(
			(await notes.write('k', { base: value, next: invalid })).error?.name,
		).toBe('InvalidWrite');
	}
	expect(isMarkdown({ body: '', fields: ['no'] })).toBe(false);
	const cycle: FieldValues = {};
	cycle.x = cycle;
	expect(isMarkdown(note('', cycle))).toBe(false);
	expect(files.get('k')).toBe(stringify(value));
	expect(await notes.write('k', { base: value, next: null })).toEqual(Ok(null));
	expect(files.has('k')).toBe(false);
});

test('writing a field checks noncanonical input and serializes the structured replacement', async () => {
	const { notes, files } = memory();
	const text = '---\r\nmisc: {"b":2,"a":1}\r\npin: false\r\n---\r\nTea';
	files.set('k', text);
	const base = note('Tea', { pin: false, misc: { a: 1, b: 2 } });
	const next = note('Tea', { ...base.fields, pin: true });
	const saving = notes.write('k', { base, next });
	next.body = 'later draft';
	expect(await saving).toEqual(Ok(null));
	expect(files.get('k')).toBe(
		stringify(note('Tea', { ...base.fields, pin: true })),
	);
});

test('saving reactive fields captures the value at submission', async () => {
	const { notes } = memory();
	const fields = new Proxy({ pin: true }, {});
	const next = new Proxy(note('Tea', fields), {});
	const saving = notes.write('k', { base: null, next });
	fields.pin = false;
	expect(await saving).toEqual(Ok(null));
	expect(await notes.get('k')).toEqual(Ok(note('Tea', { pin: true })));
});

test('pin and body can be combined in either order, subject to a fresh comparison', async () => {
	const { notes, files, store } = memory();
	const base = note('Tea', { pin: false });
	const pinned = note('Tea', { pin: true });
	const edited = note('Coffee', { pin: false });
	const both = note('Coffee', { pin: true });
	files.set('k', stringify(edited));
	const { error: stale } = await notes.write('k', { base, next: pinned });
	expect(stale).toMatchObject({ name: 'Conflict', current: edited });
	expect(reconcile({ base, next: edited }, pinned)).toEqual(
		Ok({ base: pinned, next: both }),
	);
	const { data: merged, error } = reconcile({ base, next: pinned }, edited);
	if (error) throw Error(error.name);
	expect(merged).toEqual({ base: edited, next: both });
	const apply = store.apply;
	store.apply = (key, proposal) => {
		files.set('k', 'changed again');
		return apply(key, proposal);
	};
	expect((await notes.write('k', merged)).error).toMatchObject({
		name: 'Conflict',
		current: note('changed again'),
	});
	expect(files.get('k')).toBe('changed again');
});

test('reconciliation preserves field removal, null and prototype-like keys', () => {
	const base = note('', { due: null });
	const next = note('', { ['__proto__']: null });
	const current = note('new', { due: null, extra: 2 });
	expect(reconcile({ base, next }, current)).toEqual(
		Ok({ base: current, next: note('new', { extra: 2, ['__proto__']: null }) }),
	);
	expect(reconcile({ base, next }, note('', { due: 1 })).error?.name).toBe(
		'Conflict',
	);
});

test('competing edits to a body, nested value or existence require review', () => {
	const base = note('A');
	const next = note('B');
	const current = note('C');
	for (const [write, saved] of [
		[{ base, next }, current],
		[{ base: null, next }, current],
		[{ base, next: null }, current],
		[{ base, next }, null],
		[{ base, next: note('A', { x: { a: 1 } }) }, note('A', { x: { b: 2 } })],
		[{ base, next: note('A', { x: [1, 2] }) }, note('A', { x: [2, 1] })],
	] as const)
		expect(reconcile(write, saved).error?.name).toBe('Conflict');
	expect(reconcile({ base, next }, next)).toEqual(Ok({ base: next, next }));
	expect(reconcile({ base, next: base }, current)).toEqual(
		Ok({ base: current, next: current }),
	);
});

test('an accepted write with a lost response stays unconfirmed and never replays', async () => {
	const { notes, store, files } = memory();
	let attempts = 0;
	const apply = store.apply;
	store.apply = async (key, proposal) => {
		attempts++;
		await apply(key, proposal);
		throw Error('lost reply');
	};
	const next = note('A');
	expect((await notes.write('k', { base: null, next })).error?.name).toBe(
		'Unconfirmed',
	);
	expect(await collection(store).get('k')).toEqual(Ok(next));
	files.delete('k');
	expect(await collection(store).get('k')).toEqual(Ok(null));
	expect(attempts).toBe(1);
});

test('body-only Markdown stays plain unless the body would be mistaken for metadata', async () => {
	const { notes, files } = memory();
	for (const body of ['', 'Hello\r\n', '---\nx: true\n---\n', '\uFEFFtext']) {
		const key = String(files.size);
		const next = note(body);
		expect(await notes.write(key, { base: null, next })).toEqual(Ok(null));
		expect(await notes.get(key)).toEqual(Ok(next));
		if (!body.startsWith('---') && !body.startsWith('\uFEFF'))
			expect(files.get(key)).toBe(body);
	}
});
