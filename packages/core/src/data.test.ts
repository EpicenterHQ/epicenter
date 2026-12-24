import { afterEach, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import {
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rm,
	writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Type } from 'typebox';
import { Ok } from 'wellcrafted/result';
import { expectErr, expectOk } from 'wellcrafted/testing';

import { defineData } from './data.js';
import { field } from './field.js';

const homes: string[] = [];
afterEach(async () => {
	for (const home of homes.splice(0))
		await rm(home, { recursive: true, force: true });
});

async function tempHome() {
	const home = await mkdtemp(join(tmpdir(), 'epicenter-data-'));
	homes.push(home);
	await mkdir(join(home, 'data/watches'), { recursive: true });
	await mkdir(join(home, 'data/notes'), { recursive: true });
	return home;
}

/** The definitions a home's epicenter.ts would make, at a folder nothing reads. */
const data = defineData('/nowhere/epicenter', {
	watches: {
		description: 'trip idea',
		fields: {
			to: field.text(),
			nights: Type.Optional(field.integer({ minimum: 1 })),
		},
	},
	checks: {
		description: 'research result',
		fields: { watch: field.text(), fare: field.number() },
	},
});

test('defining touches no file, and rebinding keeps the type, so an app function takes the rebound data', async () => {
	expect(existsSync('/nowhere/epicenter')).toBe(false);
	const rebound: typeof data = defineData(await tempHome(), data);
	expect(Object.keys(rebound)).toEqual(['watches', 'checks']);
	expect(rebound.checks.fields).toBe(data.checks.fields);
});

const tokyo = { fields: { to: 'Tokyo', nights: 5 }, body: 'Late March.\n' };
test('a registered collection keeps the key outside the value through create, read and delete', async () => {
	const home = await tempHome();
	const { watches } = defineData(home, data);
	const base = expectOk(await watches.get('tokyo'));
	expect(base).toBeNull();
	expectOk(await watches.write('tokyo', { base, next: tokyo }));
	expect(await readFile(join(home, 'data/watches/tokyo.md'), 'utf8')).toBe(
		'---\nto: "Tokyo"\nnights: 5\n---\nLate March.\n',
	);
	expect(await watches.get('tokyo')).toEqual(Ok(tokyo));
	expect(await watches.get('osaka')).toEqual(Ok(null));
	for (let i = 0; i < 2; i++)
		expectOk(await watches.write('tokyo', { base: tokyo, next: null }));
	expect(await watches.get('tokyo')).toEqual(Ok(null));
});

test('adding a body after a final fence keeps its first newline', async () => {
	const home = await tempHome();
	await writeFile(join(home, 'data/watches/tokyo.md'), '---\nto: "Tokyo"\n---');
	const { watches } = defineData(home, data);
	const base = expectOk(await watches.get('tokyo'));
	if (!base) throw Error('Missing Tokyo');
	const body = '\nLate March.';
	expectOk(await watches.write('tokyo', { base, next: { ...base, body } }));
	expect(expectOk(await watches.get('tokyo'))?.body).toBe(body);
});

test('field names do not collide with body, path, id or prototype properties', async () => {
	const { notes } = defineData(await tempHome(), {
		notes: {
			description: 'note',
			fields: {
				['__proto__']: field.text(),
				id: field.text(),
				path: field.text(),
				body: field.text(),
			},
		},
	});
	const next = {
		fields: {
			['__proto__']: 'kept',
			id: 'title',
			path: 'not a path',
			body: 'subtitle',
		},
		body: 'actual body',
	};
	expectOk(await notes.write('a', { base: null, next }));
	expect(expectOk(await notes.get('a'))).toEqual(next);
});

test('omit an optional field while keeping undeclared JSON fields and body', async () => {
	const home = await tempHome();
	const path = join(home, 'data/watches/tokyo.md');
	await writeFile(
		path,
		'---\nto: "Tokyo"\nnights: 5\nnote: "kept"\n---\nBody\n',
	);
	const { watches } = defineData(home, data);
	const base = expectOk(await watches.get('tokyo'));
	if (!base) throw Error('Missing Tokyo');
	const fields = { ...base.fields, to: 'Kyoto' };
	delete fields.nights;
	expectOk(
		await watches.write('tokyo', { base, next: { fields, body: base.body } }),
	);
	expect(await readFile(path, 'utf8')).toBe(
		'---\nto: "Kyoto"\nnote: "kept"\n---\nBody\n',
	);
});

test('bad records block reads, complete listings and accidental repairs', async () => {
	const home = await tempHome();
	const path = join(home, 'data/watches/bad.md');
	const { watches } = defineData(home, data);
	for (const original of [
		'---\nnights: 0\n---\n',
		'---\nto: "Tokyo"\nnights: 0\n---\n',
		'---\nto: "Tokyo"\nnote: not JSON\n---\n',
	]) {
		await writeFile(path, original);
		const error = expectErr(await watches.get('bad'));
		expect(error).toMatchObject({ name: 'InvalidRecord', key: 'bad' });
		expect(expectErr(await watches.entries())).toEqual(error);
		expect(
			expectErr(await watches.write('bad', { base: null, next: tokyo })),
		).toEqual(error);
		expect(await readFile(path, 'utf8')).toBe(original);
	}
});

test('refuse invalid proposals and stale updates without modifying files', async () => {
	const home = await tempHome();
	const { watches } = defineData(home, data);
	for (const nights of [0, 'five' as unknown as number]) {
		expect(
			expectErr(
				await watches.write('tokyo', {
					base: null,
					next: { ...tokyo, fields: { to: 'Tokyo', nights } },
				}),
			).name,
		).toBe('InvalidWrite');
	}
	expect(await readdir(join(home, 'data/watches'))).toEqual([]);
	expectOk(await watches.write('tokyo', { base: null, next: tokyo }));
	const next = { ...tokyo, body: 'new' };
	expect(
		expectErr(await watches.write('tokyo', { base: null, next })),
	).toMatchObject({ name: 'Conflict', current: tokyo });
	expect(
		expectErr(await watches.write('osaka', { base: tokyo, next })),
	).toMatchObject({ name: 'Conflict', current: null });
	expect(expectOk(await watches.get('tokyo'))).toEqual(tokyo);
});

test('a detached edit never mutates the stored record before write', async () => {
	const { watches } = defineData(await tempHome(), data);
	expectOk(await watches.write('tokyo', { base: null, next: tokyo }));
	const base = expectOk(await watches.get('tokyo'));
	if (!base) throw Error('Missing Tokyo');
	const next = structuredClone(base);
	next.fields.nights = (next.fields.nights ?? 0) + 1;
	expect(expectOk(await watches.get('tokyo'))).toEqual(tokyo);
	expectOk(await watches.write('tokyo', { base, next }));
	expect(expectOk(await watches.get('tokyo'))?.fields.nights).toBe(6);
});

test('invalid keys cannot escape the folder', async () => {
	const home = await tempHome();
	const { watches } = defineData(home, data);
	for (const key of ['../escape', 'a/b', ''])
		expect(
			(await watches.write(key, { base: null, next: tokyo })).error,
		).not.toBeNull();
	expect(await readdir(join(home, 'data/watches'))).toEqual([]);
});

test('entries read only direct Markdown files in key order', async () => {
	const home = await tempHome();
	const { watches } = defineData(home, data);
	for (const key of ['b', 'a'])
		expectOk(await watches.write(key, { base: null, next: tokyo }));
	await writeFile(join(home, 'data/watches/notes.txt'), 'other');
	expect(expectOk(await watches.entries())).toEqual([
		['a', tokyo],
		['b', tokyo],
	]);
});

test('atomic replacements leave no temporary file under data/', async () => {
	const home = await tempHome();
	const { watches } = defineData(home, data);
	expectOk(await watches.write('tokyo', { base: null, next: tokyo }));
	expectOk(
		await watches.write('tokyo', {
			base: tokyo,
			next: { ...tokyo, body: 'later' },
		}),
	);
	expect(await readdir(join(home, 'data/watches'))).toEqual(['tokyo.md']);
	expect(await readFile(join(home, '.epicenter/.gitignore'), 'utf8')).toBe(
		'*\n',
	);
});

test('invalid collection and field names are refused at registration', () => {
	expect(() =>
		defineData('/home', { Notes: { description: 'note', fields: {} } }),
	).toThrow();
	expect(() =>
		defineData('/home', {
			notes: { description: 'note', fields: { 'bad key': field.text() } },
		}),
	).toThrow();
});
