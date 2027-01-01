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

import {
	document as httpDocument,
	files as httpFiles,
} from '@epicenter/core/http';
import { file as serveFile } from '@epicenter/core/serve';

import { directory, document, pull } from './index.js';

function scratch() {
	const path = mkdtempSync(join(tmpdir(), 'http-'));
	return {
		path,
		[Symbol.dispose]() {
			rmSync(path, { recursive: true, force: true });
		},
	};
}

test('a public binding survives reopen and refuses another path before sending', async () => {
	using temp = scratch();
	let sent = 0;
	using server = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		fetch() {
			sent++;
			return new Response(null, { status: 403 });
		},
	});
	const ref = document('notes', undefined, { directory: temp.path });
	const url = new URL('/one', server.url);
	const first = httpDocument(url);
	url.pathname = '/two';
	expect((await pull(ref, first)).error?.name).toBe('AccessDenied');
	expect((await pull(ref, httpDocument(url))).error?.name).toBe(
		'DestinationMismatch',
	);
	expect(
		(
			await pull(
				ref,
				httpDocument(new URL('/one', url), {
					documentId: 'public',
					generation: 1,
					signal: new AbortController().signal,
				}),
			)
		).error?.name,
	).toBe('DestinationMismatch');
	expect(sent).toBe(1);
	expect(() => httpDocument(new URL('/one?temporary=yes', url))).toThrow();
});

test('file mounts keep keys under their root and distinguish failure from absence', async () => {
	using temp = scratch();
	const path = join(temp.path, 'assets');
	mkdirSync(join(path, 'dir'), { recursive: true });
	writeFileSync(join(path, 'dir', 'a #?.txt'), 'Welcome');
	writeFileSync(join(temp.path, 'outside'), 'Private');
	symlinkSync(join(temp.path, 'outside'), join(path, 'alias'));
	const local = directory(path);
	expect(await local.get('alias')).toBeUndefined();
	expect(await local.get('../outside')).toBeUndefined();
	const owner = new AbortController();
	const urls: string[] = [];
	const remote = httpFiles('https://example.org/files/', {
		signal: owner.signal,
		async send(url, init) {
			urls.push(url);
			if (url.endsWith('/denied')) return new Response(null, { status: 403 });
			return serveFile(
				new Request(url, init),
				local,
				decodeURIComponent(new URL(url).pathname.slice('/files/'.length)),
			);
		},
	});
	expect(await (await remote.get('dir/a #?.txt'))?.text()).toBe('Welcome');
	expect(urls).toEqual(['https://example.org/files/dir/a%20%23%3F.txt']);
	expect(await remote.get('missing')).toBeUndefined();
	await expect(remote.get('denied')).rejects.toThrow('403');
	for (const key of ['../outside', '.hidden', '/absolute', 'a//b'])
		await expect(remote.get(key)).rejects.toThrow();
	owner.abort();
	await expect(remote.get('dir/a #?.txt')).rejects.toThrow();
	expect(urls.length).toBe(3);
});
