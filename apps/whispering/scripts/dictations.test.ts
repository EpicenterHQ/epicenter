import { expect, test } from 'bun:test';
import {
	mkdirSync,
	mkdtempSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import cases from '../collection/cases.json';
import { withDictations } from '../collection/epicenter.ts';

function fixture() {
	const home = mkdtempSync(join(tmpdir(), 'dictations-'));
	const path = join(home, 'data', 'dictations');
	mkdirSync(path, { recursive: true });
	return {
		home,
		path,
		[Symbol.dispose]() {
			rmSync(home, { recursive: true, force: true });
		},
	};
}

test('Core and the native reader agree on the body or refuse the same record', async () => {
	using f = fixture();
	await withDictations(f.home, async (records) => {
		for (const [text, expected] of cases) {
			writeFileSync(join(f.path, 'item.md'), text ?? '');
			const result = await records.get('item');
			if (expected === null) expect(result.error?.name).toBe('Misfit');
			else expect(result.data?.body).toEqual(expected);
		}
	});
});

test('a delete survives reopen and rejects create and upsert retries', async () => {
	using f = fixture();
	await withDictations(f.home, async (r) => r.create('one', { body: 'June' }));
	await withDictations(f.home, async (r) =>
		expect((await r.delete('one')).data).toBe(true),
	);
	await withDictations(f.home, async (r) => {
		expect((await r.create('one', { body: 'June' })).error?.name).toBe(
			'Misfit',
		);
		expect(
			(
				await r.edit('one', () => {
					throw Error('retired id reached edit');
				})
			).error?.name,
		).toBe('Misfit');
		expect(await r.list()).toEqual([]);
	});
});

test('the writer holds the lock through a change and refuses linked records', async () => {
	using f = fixture();
	const order: string[] = [];
	await Promise.all([
		withDictations(f.home, async (r) => {
			order.push('first');
			await Bun.sleep(60);
			await r.create('one', { body: 'June' });
			order.push('saved');
		}),
		withDictations(f.home, async (r) => {
			order.push('second');
			expect((await r.get('one')).data?.body).toBe('June');
			symlinkSync('one.md', join(f.path, 'link.md'));
			expect((await r.get('link')).error?.name).toBe('Misfit');
		}),
	]);
	expect(order).toEqual(['first', 'saved', 'second']);
});
