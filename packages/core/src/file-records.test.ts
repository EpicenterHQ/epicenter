import { expect, test } from 'bun:test';
import {
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { fileRecords } from './file-records.js';

function fixture() {
	const dir = mkdtempSync(join(tmpdir(), 'records-'));
	const files = {
		prompt: join(dir, 'cleanup.md'),
		dictionary: join(dir, 'dictionary.txt'),
	};
	let tail = Promise.resolve();
	function lock<T>(run: () => Promise<T>) {
		const result = tail.then(run);
		tail = result.then(
			() => {},
			() => {},
		);
		return result;
	}
	return {
		dir,
		files,
		lock,
		open: () => fileRecords(files, lock),
		[Symbol.dispose]() {
			rmSync(dir, { recursive: true, force: true });
		},
	};
}

test('two clients serialize compare-and-swap and preserve exact on-disk bytes', async () => {
	using f = fixture();
	const a = f.open(),
		b = f.open();
	const key = 'dictionary';
	expect(await a.get(key)).toBeNull();
	expect(await a.apply(key, { base: null, next: '' })).toEqual({
		ok: true,
		created: true,
	});
	expect(await a.apply(key, { base: null, next: '' })).toEqual({ ok: true });
	const text = '\uFEFF  中文\r\n';
	expect(
		await Promise.all([
			a.apply(key, { base: '', next: text }),
			b.apply(key, { base: '', next: 'other' }),
		]),
	).toEqual([{ ok: true }, { ok: false, current: text }]);
	expect(await b.apply(key, { base: '', next: text })).toEqual({ ok: true });
	expect(readFileSync(f.files.dictionary, 'utf8')).toBe(text);
	expect(await b.entries()).toEqual([[key, text]]);
	writeFileSync(f.files.dictionary, 'external');
	expect(await a.apply(key, { base: text, next: null })).toEqual({
		ok: false,
		current: 'external',
	});
	for (let i = 0; i < 2; i++)
		expect(await b.apply(key, { base: 'external', next: null })).toEqual({
			ok: true,
		});
	expect(await a.apply(key, { base: text, next: 'offline' })).toEqual({
		ok: false,
		current: null,
	});
	expect(readdirSync(f.dir)).toEqual([]);
});

test('errors never become absence, partial listings or permission to overwrite', async () => {
	using f = fixture();
	const records = f.open();
	const key = 'dictionary';
	expect(() => fileRecords({ '../a': f.files.prompt }, f.lock)).toThrow();
	expect(() =>
		fileRecords({ a: f.files.prompt, b: f.files.prompt }, f.lock),
	).toThrow();
	await expect(records.get('../a')).rejects.toThrow();
	await expect(
		records.apply('unknown', { base: null, next: 'bad' }),
	).rejects.toThrow();
	writeFileSync(f.files.dictionary, 'safe');
	for (const next of ['a\0', '\ud800', 'é'.repeat(131073)])
		await expect(records.apply(key, { base: 'safe', next })).rejects.toThrow();
	expect(await records.get(key)).toBe('safe');
	symlinkSync(f.files.dictionary, f.files.prompt);
	await expect(
		records.apply('prompt', { base: 'safe', next: 'bad' }),
	).rejects.toThrow();
	await expect(records.entries()).rejects.toThrow();
	writeFileSync(f.files.dictionary, Buffer.from([0xff]));
	await expect(records.get(key)).rejects.toThrow();
	await expect(
		records.apply(key, { base: null, next: 'bad' }),
	).rejects.toThrow();
	expect(readFileSync(f.files.dictionary)[0]).toBe(255);
});

test('missing directories and lock failures cannot confirm a deletion', async () => {
	using f = fixture();
	const missing = fileRecords(
		{ note: join(f.dir, 'missing', 'note.md') },
		f.lock,
	);
	await expect(missing.get('note')).rejects.toThrow();
	await expect(
		missing.apply('note', { base: 'original', next: null }),
	).rejects.toThrow();
	const busy = fileRecords(f.files, () => Promise.reject(Error('Busy')));
	await expect(
		busy.apply('prompt', { base: null, next: 'draft' }),
	).rejects.toThrow('Busy');
	expect(readdirSync(f.dir)).toEqual([]);
});

test('public mapped files use the same structured bases and plain bodies', async () => {
	using f = fixture();
	const { fileRecords: records } = await import('./files-api.js');
	const config = records(f.files, f.lock);
	const next = { fields: {}, body: 'First\r\n' };
	expect(await config.write('dictionary', { base: null, next })).toEqual({
		data: null,
		error: null,
	});
	expect(readFileSync(f.files.dictionary, 'utf8')).toBe(next.body);
	const base = await config.get('dictionary');
	expect(base.data).toEqual(next);
	writeFileSync(f.files.dictionary, 'Other');
	expect(
		(await config.write('dictionary', { base: base.data, next: null })).error,
	).toMatchObject({ name: 'Conflict', current: { fields: {}, body: 'Other' } });
});
