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
import { Err, Ok } from 'wellcrafted/result';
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
	return home;
}

/** The definitions a home's epicenter.ts would make, at a folder nothing reads. */
const data = defineData('/nowhere/epicenter', {
	watches: {
		description: 'trip idea',
		fields: {
			to: field.text(),
			nights: field.integer({ min: 1, optional: true }),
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

test('a rebound handle writes a record as Markdown under data/<key>/<id>.md', async () => {
	const home = await tempHome();
	const { watches } = defineData(home, data);
	const created = await watches.create('tokyo', {
		to: 'Tokyo',
		nights: 5,
		body: 'Late March.\n',
	});
	expect(created).toEqual(
		Ok({
			path: 'data/watches/tokyo.md',
			id: 'tokyo',
			to: 'Tokyo',
			nights: 5,
			body: 'Late March.\n',
		}),
	);
	expect(await readFile(join(home, 'data/watches/tokyo.md'), 'utf8')).toBe(
		'---\nto: "Tokyo"\nnights: 5\n---\nLate March.\n',
	);
	expect((await watches.get('tokyo')).data).toEqual(created.data ?? null);
	expect(await watches.get('osaka')).toEqual(Ok(undefined));
	expect(await watches.delete('tokyo')).toEqual(Ok(true));
	expect(await watches.delete('tokyo')).toEqual(Ok(false));
});

test('adding a body after a final fence keeps its first newline', async () => {
	const home = await tempHome();
	const path = join(home, 'data/watches/tokyo.md');
	await mkdir(join(home, 'data/watches'), { recursive: true });
	await writeFile(path, '---\nto: "Tokyo"\n---');
	const { watches } = defineData(home, data);
	const body = '\nLate March.';
	expectOk(await watches.patch('tokyo', { body }));
	expect(expectOk(await watches.get('tokyo'))?.body).toBe(body);
});

test('a declared __proto__ field survives a write and read', async () => {
	const { notes } = defineData(await tempHome(), {
		notes: { description: 'note', fields: { ['__proto__']: field.text() } },
	});
	expectOk(await notes.create('a', { ['__proto__']: 'kept', body: '' }));
	expect(expectOk(await notes.get('a'))).toMatchObject({
		['__proto__']: 'kept',
	});
});

test('patch changes only the lines it names, and null removes an optional field', async () => {
	const home = await tempHome();
	const path = join(home, 'data/watches/tokyo.md');
	await mkdir(join(home, 'data/watches'), { recursive: true });
	await writeFile(
		path,
		'---\nto: "Tokyo"\nnights: 5\nnote: kept as typed\n---\nBody\n',
	);
	const { watches } = defineData(home, data);
	const patched = await watches.patch('tokyo', { nights: null, to: 'Kyoto' });
	expect(patched.error).toBeNull();
	expect(await readFile(path, 'utf8')).toBe(
		'---\nto: "Kyoto"\nnote: kept as typed\n---\nBody\n',
	);
});

test('a read reports each line that does not fit, and the record for repair', async () => {
	const home = await tempHome();
	await mkdir(join(home, 'data/watches'), { recursive: true });
	await writeFile(join(home, 'data/watches/bad.md'), '---\nnights: 0\n---\n');
	const { watches } = defineData(home, data);
	const misfit = expectErr(await watches.get('bad'));
	expect(misfit.name).toBe('Misfit');
	expect(misfit.message).toBe(
		[
			'data/watches/bad.md does not fit its fields:',
			'data/watches/bad.md: to is missing',
			'data/watches/bad.md: nights must be >= 1, not 0',
		].join('\n'),
	);
	expect((await watches.list()).map((each) => each.error)).toEqual([misfit]);
	expect(expectErr(await watches.patch('bad', {}))).toEqual(misfit);
	expect(
		expectErr(
			await watches.edit('bad', () => {
				throw new Error('A computed edit must not see an invalid record');
			}),
		),
	).toEqual(misfit);
	// A patch that fixes one problem but leaves another writes nothing, and
	// names what is still wrong.
	const partial = await watches.patch('bad', { nights: 2 });
	expect(partial.error).toMatchObject({
		name: 'Misfit',
		problems: ['to is missing'],
	});
	expect(partial.error && 'record' in partial.error).toBe(false);
	expect(await readFile(join(home, 'data/watches/bad.md'), 'utf8')).toBe(
		'---\nnights: 0\n---\n',
	);
});

test('a write it refuses writes nothing: a value that does not fit, a record already there, or one missing', async () => {
	const home = await tempHome();
	const { watches } = defineData(home, data);
	const misfit = await watches.create('tokyo', {
		to: 'Tokyo',
		nights: 'five' as unknown as number,
	});
	expect(misfit.error?.name).toBe('Misfit');
	expect(existsSync(join(home, 'data/watches/tokyo.md'))).toBe(false);
	await watches.create('tokyo', { to: 'Tokyo' });
	const before = await readFile(join(home, 'data/watches/tokyo.md'), 'utf8');
	expect((await watches.create('tokyo', { to: 'Kyoto' })).error?.name).toBe(
		'Exists',
	);
	expect((await watches.patch('osaka', { to: 'Osaka' })).error?.name).toBe(
		'Missing',
	);
	expect(await readdir(join(home, 'data/watches'))).toEqual(['tokyo.md']);
	expect(await readFile(join(home, 'data/watches/tokyo.md'), 'utf8')).toBe(
		before,
	);
});

test('edit computes a change from the record, or creates one, and its own Err writes nothing', async () => {
	const { watches } = defineData(await tempHome(), data);
	const made = await watches.edit('tokyo', (record) =>
		Ok({ to: record?.to ?? 'Tokyo', nights: (record?.nights ?? 0) + 1 }),
	);
	expect(made.data?.nights).toBe(1);
	// A change that only returns Ok adds no error name, so the names stay fixed.
	if (made.error) {
		const name: 'Misfit' = made.error.name;
		void name;
	}
	const again = await watches.edit('tokyo', (record) =>
		Ok({ nights: (record?.nights ?? 0) + 1 }),
	);
	expect(again.data?.nights).toBe(2);
	const unchanged = await watches.edit('tokyo', (record) => {
		if (record) record.nights = 99;
		return Ok({});
	});
	expect(unchanged).toEqual(again);
	const refused = await watches.edit('tokyo', () =>
		Err({ name: 'NotToday' as const, message: 'not today' }),
	);
	expect(refused).toEqual(Err({ name: 'NotToday', message: 'not today' }));
	if (refused.error) {
		const name: 'Misfit' | 'NotToday' = refused.error.name;
		void name;
	}
	expect((await watches.get('tokyo')).data?.nights).toBe(2);
});

test('an id that cannot be a file name is refused before any file is touched', async () => {
	const home = await tempHome();
	const { watches } = defineData(home, data);
	for (const id of ['../escape', 'a/b', ''])
		expect((await watches.create(id, { to: 'x' })).error?.name).toBe('Misfit');
	expect(await readdir(home)).toEqual([]);
});

test('list reads each .md file in the key folder, sorted, and nothing else', async () => {
	const home = await tempHome();
	const { watches } = defineData(home, data);
	await watches.create('b', { to: 'B' });
	await watches.create('a', { to: 'A' });
	await writeFile(join(home, 'data/watches/notes.txt'), 'not a record');
	expect((await watches.list()).map((read) => read.data?.id)).toEqual([
		'a',
		'b',
	]);
});

test('a write leaves no temporary file under data/', async () => {
	const home = await tempHome();
	const { watches } = defineData(home, data);
	await watches.create('tokyo', { to: 'Tokyo' });
	await watches.patch('tokyo', { to: 'Kyoto' });
	expect(await readdir(join(home, 'data/watches'))).toEqual(['tokyo.md']);
	expect(await readFile(join(home, '.epicenter/.gitignore'), 'utf8')).toBe(
		'*\n',
	);
});

test('a key or field name that cannot be a folder or a front matter line is refused', () => {
	expect(() =>
		defineData('/home', { Notes: { description: 'note', fields: {} } }),
	).toThrow('must be lowercase');
	expect(() =>
		defineData('/home', {
			notes: { description: 'note', fields: { id: field.text() } },
		}),
	).toThrow('reserves the field "id"');
});

test('nested object fields omit undefined optional properties instead of writing invalid JSON', async () => {
	const home = await tempHome();
	const { items } = defineData(home, {
		items: {
			description: 'item',
			fields: {
				meta: Type.Object({
					note: Type.Optional(Type.String()),
					tags: Type.Optional(Type.Array(Type.String())),
				}),
			},
		},
	});
	const created = expectOk(
		await items.create('a', { meta: { note: undefined } }),
	);
	expect(created.meta).toEqual({});
	expect(await readFile(join(home, 'data/items/a.md'), 'utf8')).toContain(
		'meta: {}\n',
	);
	const patched = expectOk(
		await items.patch('a', { meta: { note: 'kept', tags: undefined } }),
	);
	expect(patched.meta).toEqual({ note: 'kept' });
	expect(await readFile(join(home, 'data/items/a.md'), 'utf8')).toContain(
		'meta: {"note": "kept"}\n',
	);
});
