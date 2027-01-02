import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { unwrap } from 'wellcrafted/result';

import { fileRecords } from './files-api.js';
import { records as httpRecords } from './http.js';
import { records as serveRecords } from './serve.js';

function fixture() {
	const dir = mkdtempSync(join(tmpdir(), 'record-route-'));
	const lock = <T>(run: () => Promise<T>) => run();
	return {
		dir,
		lock,
		folder: fileRecords(dir, lock),
		[Symbol.dispose]() {
			rmSync(dir, { recursive: true, force: true });
		},
	};
}

test('serve exact sources and continue after a deleted cursor without skipping the following record', async () => {
	using f = fixture();
	const source = '---\ntitle: "Quoted"\n---\nHello';
	for (let i = 0; i < 33; i++)
		writeFileSync(join(f.dir, 'item-' + (100 + i) + '.md'), source);
	let requests = 0;
	const client = httpRecords('https://example.org/lessons', {
		async send(url, init) {
			const reply = await serveRecords(new Request(url, init), f.folder);
			if (++requests === 1) unlinkSync(join(f.dir, 'item-131.md'));
			return reply;
		},
	});
	const entries = unwrap(await client.entries());
	expect(entries.length).toBe(33);
	expect(entries.at(-1)?.[0]).toBe('item-132');
	expect(requests).toBe(2);
	const reply = await serveRecords(
		new Request('https://example.org'),
		f.folder,
		'item-132',
	);
	expect(await reply.json()).toEqual({ key: 'item-132', source });
});

test('refuse unauthorized or invalid writes without changing the folder', async () => {
	using f = fixture();
	const write = (text = 'new') =>
		new Request('https://example.org', {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ base: null, next: text }),
		});
	expect(
		(await serveRecords(write(), f.folder, 'today', { readOnly: true })).status,
	).toBe(403);
	expect(
		(
			await serveRecords(write(), f.folder, 'today', {
				signal: AbortSignal.abort(),
			})
		).status,
	).toBe(403);
	expect((await serveRecords(write(), f.folder, '.private')).status).toBe(400);
	expect(
		(await serveRecords(write('x'.repeat(256 * 1024 + 1)), f.folder, 'today'))
			.status,
	).toBe(413);
	const typed = fileRecords(f.dir, f.lock, {});
	expect('sources' in typed).toBe(false);
	// @ts-expect-error A schema-checked handle must never fall through to a raw write.
	await expect(serveRecords(write(), typed, 'today')).rejects.toThrow(
		'schema-free',
	);
	expect(unwrap(await f.folder.entries())).toEqual([]);
});
