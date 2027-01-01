import { expect, test } from 'bun:test';

import { chromium, webkit } from 'playwright';

import type { blobs } from '../src/blobs.js';

declare global {
	interface Window {
		blobs: typeof blobs;
	}
}

const fixture = await Bun.build({
	entrypoints: [import.meta.dir + '/../src/blobs.ts'],
	target: 'browser',
});
if (!fixture.success) throw new AggregateError(fixture.logs);
const script = await fixture.outputs[0]!.text();

for (const engine of [chromium, webkit]) {
	test(`${engine.name()} persists only bytes and type, replaces atomically and lists keys without values`, async () => {
		// WebKit refuses native IndexedDB blobs in private contexts. An empty
		// path gives each run a fresh, Playwright-managed temporary profile.
		const browser = await engine.launchPersistentContext('');
		try {
			const page = await browser.newPage();
			await page.route('**/*', (route) =>
				route.fulfill(
					route.request().url().endsWith('/blobs.js')
						? { contentType: 'text/javascript', body: script }
						: {
								contentType: 'text/html',
								body: `<script type="module">import { blobs } from '/blobs.js'; window.blobs = blobs;</script>`,
							},
				),
			);
			await page.goto('https://blobs.example/');
			const invalid = await page.evaluate(async () => {
				const open = IDBFactory.prototype.open;
				let opens = 0;
				IDBFactory.prototype.open = function () {
					opens++;
					throw new DOMException('Storage denied', 'SecurityError');
				};
				const store = window.blobs('attachments');
				const nameError = (await window.blobs('../bad').keys()).error?.name;
				const idErrors = new Set<string | undefined>();
				for (const id of [
					'',
					'.',
					'..',
					'../x',
					'x\\y',
					'a\0b',
					'\ud800',
					'é'.repeat(121),
				]) {
					idErrors.add((await store.put(id, new Blob())).error?.name);
					idErrors.add((await store.get(id)).error?.name);
					idErrors.add((await store.delete(id)).error?.name);
				}
				const before = opens;
				const { error } = await store.keys();
				IDBFactory.prototype.open = open;
				return { before, nameError, idErrors: [...idErrors], error };
			});
			expect(invalid.before).toBe(0);
			expect(invalid.nameError).toBe('InvalidBlobStoreName');
			expect(invalid.idErrors).toEqual(['InvalidBlobId']);
			expect(invalid.error).toMatchObject({
				operation: 'keys',
				reason: 'SecurityError',
			});

			const saved = await page.evaluate(async () => {
				const file = new File(
					[new Uint8Array([0, 255, 128, 1])],
					'private.txt',
					{ type: 'application/x-test', lastModified: 123 },
				);
				return (await window.blobs('attachments').put('A-1', file)).error;
			});
			expect(saved).toBeNull();
			await page.reload();
			const after = await page.evaluate(async () => {
				const store = window.blobs('attachments');
				const { data, error } = await store.get('A-1');
				if (!data) throw Error(error?.message ?? 'Missing file');
				return {
					bytes: [...new Uint8Array(await data.arrayBuffer())],
					type: data.type,
					plain: Object.getPrototypeOf(data) === Blob.prototype,
					other: await window.blobs('other').get('A-1'),
				};
			});
			expect(after).toEqual({
				bytes: [0, 255, 128, 1],
				type: 'application/x-test',
				plain: true,
				other: { data: null, error: null },
			});

			const failures = await page.evaluate(async () => {
				const store = window.blobs('attachments');
				const put = IDBObjectStore.prototype.put;
				IDBObjectStore.prototype.put = function () {
					throw new DOMException('Disk full', 'QuotaExceededError');
				};
				const { error: quota } = await store.put('A-1', new Blob());
				// A duplicate add fails asynchronously, unlike a synchronous throw.
				IDBObjectStore.prototype.put = IDBObjectStore.prototype.add;
				const { error: duplicate } = await store.put('A-1', new Blob());
				IDBObjectStore.prototype.put = function (value, key) {
					const request = put.call(this, value, key);
					request.addEventListener('success', () => this.transaction.abort());
					return request;
				};
				const { error: aborted } = await store.put('A-1', new Blob());
				IDBObjectStore.prototype.put = put;
				const { data } = await store.get('A-1');
				return {
					quota,
					duplicate,
					aborted,
					bytes: data && [...new Uint8Array(await data.arrayBuffer())],
				};
			});
			expect(failures.quota).toMatchObject({
				operation: 'put',
				reason: 'QuotaExceededError',
			});
			expect(failures.duplicate).toMatchObject({
				operation: 'put',
				reason: 'ConstraintError',
			});
			expect(failures.aborted).toMatchObject({
				operation: 'put',
				reason: 'AbortError',
			});
			expect(failures.bytes).toEqual([0, 255, 128, 1]);

			const replaced = await page.evaluate(async () => {
				const store = window.blobs('attachments');
				const write = store.put(
					'A-1',
					new Blob(['new'], { type: 'text/plain' }),
				);
				const reads = await Promise.all(
					Array.from({ length: 5 }, async () => {
						const { data, error } = await store.get('A-1');
						if (!data)
							throw Error(error?.message ?? 'Lost blob during replacement');
						return [data.type, ...new Uint8Array(await data.arrayBuffer())];
					}),
				);
				const { error } = await write;
				const { data } = await store.get('A-1');
				return { error, reads, text: await data?.text(), type: data?.type };
			});
			expect(replaced).toMatchObject({
				error: null,
				text: 'new',
				type: 'text/plain',
			});
			for (const read of replaced.reads)
				expect([
					['application/x-test', 0, 255, 128, 1],
					['text/plain', 110, 101, 119],
				]).toContainEqual(read);

			const inventory = await page.evaluate(async () => {
				const store = window.blobs('attachments');
				const { error } = await store.put('a-1', new Blob());
				if (error) throw Error(error.message);
				const proto = IDBObjectStore.prototype;
				const keys = proto.getAllKeys;
				let scans = 0;
				proto.getAllKeys = function (...args) {
					scans++;
					return keys.apply(this, args);
				};
				for (const method of ['get', 'getAll', 'openCursor'] as const) {
					proto[method] = () => {
						throw Error('Unexpected value scan');
					};
				}
				const before = await store.keys();
				const deleted = await Promise.all([
					store.delete('A-1'),
					store.delete('A-1'),
				]);
				return { before, deleted, after: await store.keys(), scans };
			});
			expect(inventory.before).toEqual({ data: ['A-1', 'a-1'], error: null });
			expect(inventory.deleted).toContainEqual({ data: true, error: null });
			expect(inventory.deleted).toContainEqual({ data: false, error: null });
			expect(inventory.after).toEqual({ data: ['a-1'], error: null });
			expect(inventory.scans).toBe(2);
			await page.reload();
			expect(
				await page.evaluate(() => window.blobs('attachments').get('A-1')),
			).toEqual({ data: null, error: null });
		} finally {
			await browser.close();
		}
	}, 30000);
}
