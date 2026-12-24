import { expect, test } from 'bun:test';

import * as Y from '@y/y';
import { chromium, webkit } from 'playwright';
for (const engine of [chromium, webkit]) {
	test(
		engine.name() + ' reloads native edits after whenSaved resolves',
		async () => {
			const build = await Bun.build({
				entrypoints: [import.meta.dir + '/../dist/index.js'],
				target: 'browser',
			});
			if (!build.success) throw new AggregateError(build.logs);
			const js = await build.outputs[0]!.text();
			const browser = await engine.launch();
			try {
				const page = await browser.newPage();
				await page.route('**/*', (route) =>
					route.request().url().endsWith('/client.js')
						? route.fulfill({ contentType: 'text/javascript', body: js })
						: route.fulfill({
								contentType: 'text/html',
								body: '<title>Documents</title>',
							}),
				);
				await page.goto('https://document.example/');
				// A save waiter covers its own edits. Finishing it must not tell the UI
				// that a later write is saved. Abort the next real IndexedDB transaction
				// and verify an unrelated success cannot turn a failed history green.
				const state = await page.evaluate(async () => {
					const url = '/client.js';
					const { local, sync, pull } = await import(url);
					const source = local.markdown('source'),
						target = local.markdown('target');
					const handle = (await source.open()).data;
					const seen: string[] = [];
					handle.onSaveStateChange((s: { status: string }) =>
						seen.push(s.status),
					);
					if (handle.set('a', { fields: {}, body: 'one' }).error)
						throw Error('First edit');
					const throughFirst = handle.whenSaved();
					await Promise.resolve(); // Start the first snapshot before editing again.
					if (handle.set('a', { body: 'two' }).error)
						throw Error('Second edit');
					if ((await throughFirst).error) throw Error('First save');
					const during = handle.saveState.status;
					if ((await handle.whenSaved()).error) throw Error('Second save');
					if ((await handle.close()).error) throw Error('Close failed');
					if ((await sync(source, target)).error) throw Error('Cold exchange');
					const other = (await target.open()).data;
					const copied = other.get('a').body;
					if (other.delete('a').error || (await other.whenSaved()).error)
						throw Error('Remove');
					if ((await other.close()).error) throw Error('Close failed');
					if ((await pull(source, target)).error) throw Error('Cold deletion');
					const reopened = (await source.open()).data;
					const deleted = reopened.get('a') === undefined;
					const original = IDBObjectStore.prototype.add;
					IDBObjectStore.prototype.add = function (value) {
						IDBObjectStore.prototype.add = original;
						const request = original.call(this, value);
						this.transaction.abort();
						return request;
					};
					reopened.set('b', { fields: {}, body: 'recover me' });
					await Promise.resolve();
					reopened.set('c', { fields: {}, body: 'independent' });
					const result = await reopened.whenSaved();
					return {
						seen,
						during,
						copied,
						deleted,
						failed: result.error?.name,
						state: reopened.saveState.status,
						body: reopened.get('b').body,
						blocked: (await sync(source, target)).error?.name,
					};
				});
				expect(state).toEqual({
					seen: ['saving', 'saved'],
					during: 'saving',
					copied: 'two',
					deleted: true,
					failed: 'StorageFailed',
					state: 'failed',
					body: 'recover me',
					blocked: 'StorageFailed',
				});
				expect(
					await page.evaluate(async () => {
						const url = '/client.js';
						const { local } = await import(url);
						const ref = local.markdown('source');
						return (await ref.open()).error?.name;
					}),
				).toBe('StorageFailed');
				await page.reload();
				expect(
					await page.evaluate(async () => {
						const url = '/client.js';
						const { local } = await import(url);
						const handle = (await local.markdown('source').open()).data;
						return handle.entries();
					}),
				).toEqual([]);
				expect(
					await page.evaluate(async () => {
						const url = '/client.js';
						const { local } = await import(url);
						const handle = (await local.markdown('removed').open()).data;
						const events: string[] = [];
						handle.onSaveStateChange((state: { error: { name: string } }) =>
							events.push(state.error.name),
						);
						if ((await local.removeDocument('removed', 'markdown')).error)
							throw Error('Remove failed');
						return events;
					}),
				).toEqual(['DocumentClosed']);
				// A transient failure can be repaired. An older writer changing
				// the durable state must never be overwritten by a retry.
				expect(
					await page.evaluate(async () => {
						const url = '/client.js';
						const { local } = await import(url);
						const ref = local.markdown('retry');
						const handle = (await ref.open()).data;
						const add = IDBObjectStore.prototype.add;
						IDBObjectStore.prototype.add = function (value) {
							IDBObjectStore.prototype.add = add;
							const request = add.call(this, value);
							this.transaction.abort();
							return request;
						};
						const edit = handle.set('note', { fields: {}, body: 'recovered' });
						if (edit.error || edit instanceof Promise)
							throw Error('Edit was not synchronous');
						const failed = await handle.whenSaved();
						const retries = await Promise.all([
							handle.retrySave(),
							handle.retrySave(),
						]);
						if (retries.some((r) => r.error) || (await handle.close()).error)
							throw Error('Retry failed');
						const reopened = (await ref.open()).data;
						const text = reopened.get('note').body;
						await new Promise<void>((resolve, reject) => {
							const open = indexedDB.open('epicenter:document:retry');
							open.onsuccess = () => {
								const db = open.result;
								const tx = db.transaction('updates', 'readwrite');
								const updates = tx.objectStore('updates');
								const rows = updates.getAll();
								rows.onsuccess = () => updates.add(rows.result[0]);
								tx.oncomplete = () => {
									db.close();
									resolve();
								};
								tx.onabort = () => reject(tx.error);
							};
						});
						reopened.set('note', { body: 'stale' });
						const conflict = await reopened.whenSaved();
						const retry = await reopened.retrySave();
						const closed = await reopened.close();
						const last = (await ref.open()).data;
						return [
							failed.error?.name,
							text,
							conflict.error?.name,
							retry.error?.name,
							closed.error?.name,
							last.get('note').body,
						];
					}),
				).toEqual([
					'StorageFailed',
					'recovered',
					'StorageFailed',
					'StorageFailed',
					'StorageFailed',
					'recovered',
				]);
				const run = (write: boolean) =>
					page.evaluate(async (write) => {
						const url = '/client.js';
						const { local } = await import(url);
						const notes = (await local.markdown('notes').open()).data;
						if (write) {
							if (
								(
									await notes.set('a', {
										fields: { title: 'Shopping' },
										body: 'Milk',
									})
								).error
							)
								throw Error('Save failed');
							notes.node('a').insert(4, ' and honey');
							if ((await notes.whenSaved()).error) throw Error('Save failed');
						}
						return notes.get('a');
					}, write);
				await run(true);
				await page.reload();
				expect(await run(false)).toEqual({
					fields: { title: 'Shopping' },
					body: 'Milk and honey',
				});
				expect(
					await page.evaluate(async () => {
						const url = '/client.js';
						const { local } = await import(url);
						Object.defineProperty(window, 'indexedDB', {
							get() {
								throw new DOMException('Blocked', 'SecurityError');
							},
						});
						return (await local.documents('markdown')).error?.name;
					}),
				).toBe('DiscoveryUnavailable');
			} finally {
				await browser.close();
			}
		},
		15000,
	);
}

for (const engine of [chromium, webkit]) {
	test(
		engine.name() +
			' reopens a drawing without rewriting it and merges edits only on request',
		async () => {
			const bundle = await Bun.build({
				entrypoints: [import.meta.dir + '/drawing.ts'],
				target: 'browser',
			});
			if (!bundle.success) throw new AggregateError(bundle.logs);
			const script = await bundle.outputs[0]!.text();
			const browser = await engine.launch();
			try {
				const page = await browser.newPage();
				await page.route('**/*', (route) =>
					route.request().url().endsWith('/app.js')
						? route.fulfill({ contentType: 'text/javascript', body: script })
						: route.fulfill({
								contentType: 'text/html',
								body: '<canvas></canvas><script type="module" src="/app.js"></script>',
							}),
				);
				const peer = new Y.Doc();
				const shapes = peer.get('shapes', 'shapes');
				const remote = shapes.setAttr('remote', new Y.Node('row'));
				for (const [key, value] of Object.entries({
					x: 70,
					y: 12,
					width: 28,
					height: 14,
					fill: '#ff0000',
				}))
					remote.setAttr(key, value);
				let calls = 0;
				await page.exposeFunction(
					'exchange',
					({
						stateVector,
						update,
						format,
					}: {
						stateVector: string;
						update?: string;
						format?: string;
					}) => {
						calls++;
						expect(format).toBe('yjs');
						if (update) Y.applyUpdateV2(peer, Buffer.from(update, 'base64'));
						return {
							error: null,
							data: {
								update: Buffer.from(
									Y.encodeStateAsUpdateV2(
										peer,
										Buffer.from(stateVector, 'base64'),
									),
								).toString('base64'),
								stateVector: Buffer.from(Y.encodeStateVector(peer)).toString(
									'base64',
								),
							},
						};
					},
				);
				await page.addInitScript(() => {
					const transaction = IDBDatabase.prototype.transaction;
					IDBDatabase.prototype.transaction = function (stores, mode, options) {
						if (this.name === 'epicenter:yjs:board' && mode === 'readwrite')
							document.documentElement.dataset.written = 'yes';
						return transaction.call(this, stores, mode, options);
					};
				});
				await page.goto('https://canvas.example/');
				await page.getByPlaceholder('Caption').fill('Entrance');
				await page
					.locator('canvas[data-ready]')
					.click({ position: { x: 25, y: 42 }, timeout: 3000 });
				await page.locator('canvas[data-saved]').waitFor({ timeout: 3000 });
				const pixels = (x: number, y: number) =>
					page.evaluate(
						([x, y]: [number, number]) =>
							Array.from(
								document.querySelectorAll('canvas'),
								(c) => c.getContext('2d')!.getImageData(x, y, 1, 1).data[3],
							),
						[x, y] as [number, number],
					);
				const reopen = async () => {
					await page.reload();
					await page.locator('canvas[data-ready]').waitFor({ timeout: 3000 });
					expect(
						await page.locator('html').getAttribute('data-written'),
					).toBeNull();
				};
				expect(await page.locator('html').getAttribute('data-written')).toBe(
					'yes',
				);
				await reopen();
				expect(await pixels(26, 43)).toEqual([255, 255]);
				expect(await pixels(71, 13)).toEqual([0, 0]);
				expect(calls).toBe(0);
				const exchange = () =>
					page.evaluate(async () => {
						const url = '/app.js';
						const { exchangeDrawing } = await import(url);
						await exchangeDrawing(Reflect.get(window, 'exchange'));
					});
				await exchange();
				expect(calls).toBe(2);
				const id = Array.from(shapes.attrKeys()).find(
					(key) => key !== 'remote',
				);
				if (typeof id !== 'string') throw Error('Missing local shape');
				const localShape = shapes.getAttr(id);
				if (!(localShape instanceof Y.Node)) throw Error('Missing row');
				expect(localShape.getAttr('x')).toBe(25);
				expect(localShape.toArray().join('')).toBe('Entrance');
				expect(await pixels(71, 13)).toEqual([255, 255]);
				await reopen();
				expect(await pixels(71, 13)).toEqual([255, 255]);
				shapes.deleteAttr(id);
				await exchange();
				expect(await pixels(26, 43)).toEqual([0, 0]);
				await reopen();
				expect(await pixels(26, 43)).toEqual([0, 0]);
				expect(await pixels(71, 13)).toEqual([255, 255]);
				peer.destroy();
			} finally {
				await browser.close();
			}
		},
		15000,
	);
}

for (const engine of [chromium, webkit]) {
	test(
		engine.name() +
			' merges nested rehearsal cues, preserves emphasis and recovers a failed save',
		async () => {
			const bundle = await Bun.build({
				entrypoints: [import.meta.dir + '/cue-sheet.ts'],
				target: 'browser',
			});
			if (!bundle.success) throw new AggregateError(bundle.logs);
			const script = await bundle.outputs[0]!.text();
			const browser = await engine.launch();
			try {
				async function open() {
					const page = await browser.newPage();
					page.setDefaultTimeout(3000);
					await page.route('**/*', (route) =>
						route.request().url().endsWith('/app.js')
							? route.fulfill({ contentType: 'text/javascript', body: script })
							: route.fulfill({
									contentType: 'text/html',
									body: '<script type="module" src="/app.js"></script>',
								}),
					);
					await page.goto('https://rehearsal.example/');
					await page.locator('form').waitFor();
					return {
						page,
						async add(text: string, extend = false, bold = false) {
							await page.getByLabel('Direction').fill(text);
							await page.getByLabel('Emphasis').setChecked(bold);
							await page
								.getByText(extend ? 'Extend last cue' : 'New cue')
								.click();
						},
						state: () =>
							page.evaluate(async () => {
								const url = '/app.js';
								const { sheet } = await import(url);
								if ((await sheet.whenSaved()).error) throw Error('Save failed');
								return Array.from<number>(sheet.state());
							}),
						apply: (bytes: number[]) =>
							page.evaluate(async (data) => {
								const url = '/app.js';
								const { sheet } = await import(url);
								return sheet.apply(new Uint8Array(data)).error?.name ?? null;
							}, bytes),
					};
				}
				const a = await open(),
					b = await open();
				await a.add('Curtain');
				expect(await b.apply(await a.state())).toBeNull();
				await a.add('lights', true, true);
				await b.add('music', true);
				const left = await a.state(),
					right = await b.state();
				expect(await a.apply(right.slice(0, -1))).toBe('InvalidUpdate');
				expect(await a.state()).toEqual(left);
				expect(await a.apply(right)).toBeNull();
				expect(await b.apply(left)).toBeNull();
				const merged = await a.page.locator('li').innerText();
				expect(merged).toContain('music');
				expect(await b.page.locator('li').innerText()).toBe(merged);
				for (const { page } of [a, b])
					expect((await page.locator('strong').innerText()).trim()).toBe(
						'lights',
					);
				await a.state();
				await a.page.evaluate(() => {
					const add = IDBObjectStore.prototype.add;
					IDBObjectStore.prototype.add = function (value) {
						IDBObjectStore.prototype.add = add;
						const request = add.call(this, value);
						this.transaction.abort();
						return request;
					};
				});
				await a.add('Blackout');
				await a.page.locator('#retry').waitFor();
				expect(await a.apply(right)).toBe('StorageFailed');
				await a.page.locator('#retry').click();
				await a.page.locator('output', { hasText: 'saved' }).waitFor();
				await a.state();
				await a.page.reload();
				expect(await a.page.locator('li').first().innerText()).toBe(merged);
				expect(await a.page.locator('li').last().innerText()).toBe('Blackout');
				expect((await a.page.locator('strong').innerText()).trim()).toBe(
					'lights',
				);
				await a.page.evaluate(async () => {
					const url = '/app.js';
					const { sheet } = await import(url);
					await sheet.close();
				});
				expect(await a.apply(right)).toBe('DocumentClosed');
			} finally {
				await browser.close();
			}
		},
		15000,
	);
}
