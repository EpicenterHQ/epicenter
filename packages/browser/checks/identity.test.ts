import { expect, test } from 'bun:test';

import * as Y from '@y/y';
import { chromium, webkit } from 'playwright';

import type { Space } from '../src/cloud.js';
import type { DocumentHandle } from '../src/index.js';

declare global {
	interface Window {
		tasks: DocumentHandle;
		stale: DocumentHandle;
		account: Space;
	}
}
const site = 'https://document.example';
const issuer = 'https://account.example';
for (const engine of [chromium, webkit]) {
	test(
		engine.name() +
			' keeps one offline copy through sync, reconnect and cross-tab removal',
		async () => {
			const browser = await engine.launch();
			const server = new Y.Doc();
			try {
				const context = await browser.newContext();
				const requests: string[] = [];
				let user = 'a';
				const script = await Bun.file(
					import.meta.dir + '/../dist/epicenter.js',
				).text();
				await context.route('**/*', (route) => {
					const req = route.request();
					const { origin, pathname } = new URL(req.url());
					if (origin === site)
						return route.fulfill(
							pathname === '/client.js'
								? { contentType: 'text/javascript', body: script }
								: { contentType: 'text/html', body: '<title>Test</title>' },
						);
					if (origin !== issuer) return route.abort();
					if (pathname === '/api/auth/oauth2/authorize') {
						const params = new URL(req.url()).searchParams;
						const location = new URL('/callback', site);
						location.searchParams.set('state', params.get('state')!);
						location.searchParams.set('code', 'test-code');
						location.searchParams.set('iss', issuer + '/api/auth');
						return route.fulfill({
							contentType: 'text/html',
							body:
								'<script>location.replace(' +
								JSON.stringify(location.href) +
								')</script>',
						});
					}
					const headers = {
						'access-control-allow-origin': site,
						'access-control-allow-headers': 'content-type, authorization',
						'access-control-allow-methods': 'GET, POST',
					};
					if (req.method() === 'OPTIONS')
						return route.fulfill({ headers, status: 204 });
					if (pathname === '/api/auth/oauth2/token')
						return route.fulfill({
							headers,
							json: {
								access_token: 'ec_at_test',
								token_type: 'Bearer',
								scope: 'data',
								expires_in: 3600,
							},
						});
					if (req.headers().authorization !== 'Bearer ec_at_test')
						return route.fulfill({ headers, status: 403 });
					if (pathname === '/v1/me')
						return route.fulfill({
							headers,
							json: {
								id: 'app-' + user.repeat(32),
								spaceId: user,
								space: 'Personal',
								scopes: ['data'],
							},
						});
					if (req.method() === 'GET' && pathname === '/v1/collections')
						return route.fulfill({
							headers,
							json: {
								app: 'origin:' + site,
								collections: [
									{ kind: 'document', collection: 'tasks' },
									{ kind: 'records', collection: 'files' },
								],
							},
						});
					if (
						req.method() !== 'POST' ||
						pathname !== '/v1/documents/tasks/sync'
					)
						return route.abort();
					const { generation, stateVector, update } = req.postDataJSON();
					if (generation !== 1) return route.fulfill({ headers, status: 409 });
					requests.push('tasks' + (update ? ':push' : ':pull'));
					if (update) Y.applyUpdateV2(server, Buffer.from(update, 'base64'));
					return route.fulfill({
						headers,
						json: {
							generation,
							stateVector: Buffer.from(Y.encodeStateVector(server)).toString(
								'base64',
							),
							update: Buffer.from(
								Y.encodeStateAsUpdateV2(
									server,
									Buffer.from(stateVector, 'base64'),
								),
							).toString('base64'),
						},
					});
				});
				const page = await context.newPage();
				const other = await context.newPage();
				await Promise.all([page.goto(site), other.goto(site)]);
				await other.evaluate(async () => {
					const url = '/client.js';
					const sdk = await import(url);
					Object.assign(window, {
						stale: (await sdk.document('tasks').open()).data,
					});
				});
				expect(
					await page.evaluate(async () => {
						const url = '/client.js';
						const sdk = await import(url);
						const { pull } = sdk;
						const ref = sdk.document('tasks');
						return [
							(await ref.open()).error?.name,
							(
								await pull(ref, () => {
									throw Error('unexpected exchange');
								})
							).error?.name,
							(await sdk.removeDocument('tasks')).error?.name,
						];
					}),
				).toEqual(['DocumentBusy', 'DocumentBusy', 'DocumentBusy']);
				await other.evaluate(async () => {
					if ((await window.stale.close()).error) throw Error('Close failed');
				});
				await context.setOffline(true);
				await page.evaluate(async () => {
					const url = '/client.js';
					const sdk = await import(url);
					const tasks = (await sdk.document('tasks').open()).data;
					if ((await tasks.map('tasks').set('one', 'offline')).error)
						throw Error('Save failed');
					if ((await tasks.close()).error) throw Error('Close failed');
					await new Promise<void>((resolve, reject) => {
						const db = indexedDB.open('unrelated');
						db.onsuccess = () => {
							db.result.close();
							resolve();
						};
						db.onerror = () => reject(db.error);
					});
				});
				await context.setOffline(false);
				const ask = async (tab: typeof page) =>
					tab.evaluate(async (issuer) => {
						const url = '/client.js';
						const sdk = await import(url);
						const { cloud } = sdk;
						const { data: tasks, error } = await sdk.document('tasks').open();
						if (error && error.name !== 'DocumentBusy')
							throw Error(error.message);
						const account = (
							await cloud.connect({
								server: issuer,
								clientId: 'tasks',
								space: true,
							})
						).data.space;
						Object.assign(window, { account, tasks });
						return account.id;
					}, issuer);
				await ask(page);
				expect(requests).toEqual([]);
				expect(
					await page.evaluate(async () => {
						const url = '/client.js';
						const sdk = await import(url);
						const { sync } = sdk;
						const { account, tasks } = window;
						const { error } = await sync(tasks, account);
						if (error) throw Error(error.message);
						const names = (await account.documents()).data;
						account.disconnect();
						const stopped =
							(await sync(tasks, account)).error?.name === 'Aborted';
						if ((await tasks.map('tasks').set('one', 'after disconnect')).error)
							throw Error('Save failed');
						const sibling = (await sdk.document('tasks').open()).data;
						if ((await tasks.close()).error || (await sibling.close()).error)
							throw Error('Close failed');
						return [
							tasks !== sibling,
							(await sdk.documents()).data,
							names,
							stopped,
							(await indexedDB.databases()).length,
						];
					}),
				).toEqual([true, ['tasks'], ['tasks'], true, 2]);
				expect(requests).toEqual(['tasks:pull', 'tasks:push']);
				await ask(other);
				expect(
					await other.evaluate(async () => {
						const url = '/client.js';
						const { pull } = await import(url);
						const { error } = await pull(window.tasks, window.account);
						if (error) throw Error(error.message);
						const body = window.tasks.map('tasks').get('one');
						if ((await window.tasks.close()).error) throw Error('Close failed');
						return body;
					}),
				).toBe('after disconnect');
				await page.reload();
				await page.evaluate(async () => {
					const url = '/client.js';
					await import(url);
				});
				await context.setOffline(true);
				expect(
					await page.evaluate(async () => {
						const url = '/client.js';
						const sdk = await import(url);
						return (await sdk.document('tasks').open()).data
							.map('tasks')
							.get('one');
					}),
				).toBe('after disconnect');
				await context.setOffline(false);
				expect(
					await page.evaluate(async (issuer) => {
						const url = '/client.js';
						const sdk = await import(url);
						const { cloud, pull } = sdk;
						const tasks = (await sdk.document('tasks').open()).data;
						const { error } = await pull(
							tasks,
							(
								await cloud.connect({
									server: issuer,
									clientId: 'tasks',
									space: true,
								})
							).data.space,
						);
						if (error) throw Error(error.message);
						return tasks.map('tasks').get('one');
					}, issuer),
				).toBe('after disconnect');
				user = 'b';
				await ask(page);
				expect(
					await page.evaluate(async () => {
						const url = '/client.js';
						const { pull } = await import(url);
						return (await pull(window.tasks, window.account)).error?.name;
					}),
				).toBe('DestinationMismatch');
				expect(requests).toEqual([
					'tasks:pull',
					'tasks:push',
					'tasks:pull',
					'tasks:pull',
				]);
				await page.evaluate(async () => {
					const url = '/client.js';
					const sdk = await import(url);
					await sdk.removeDocument('tasks');
				});
				expect(
					await other.evaluate(async () => {
						const url = '/client.js';
						const sdk = await import(url);
						const { stale } = window;
						return [
							stale.signal.aborted,
							(await sdk.documents()).data,
							(await indexedDB.databases()).map((row) => row.name),
						];
					}),
				).toEqual([true, [], ['unrelated']]);
				user = 'a';
				expect(
					await page.evaluate(async (issuer) => {
						const url = '/client.js';
						const sdk = await import(url);
						const { cloud, pull } = sdk;
						const tasks = (await sdk.document('tasks').open()).data;
						const before = tasks.map('tasks').entries();
						const { error } = await pull(
							tasks,
							(
								await cloud.connect({
									server: issuer,
									clientId: 'tasks',
									space: true,
								})
							).data.space,
						);
						if (error) throw Error(error.message);
						return [before, tasks.map('tasks').get('one')];
					}, issuer),
				).toEqual([[], 'offline']);
				// Missing metadata must never make an existing replica claimable again.
				expect(
					await page.evaluate(async () => {
						const url = '/client.js';
						const sdk = await import(url);
						const { pull } = sdk;
						const db = await new Promise<IDBDatabase>((resolve, reject) => {
							const open = indexedDB.open('epicenter:documents:tasks');
							open.onsuccess = () => resolve(open.result);
							open.onerror = () => reject(open.error);
						});
						try {
							await new Promise<void>((resolve, reject) => {
								const tx = db.transaction('metadata', 'readwrite');
								tx.objectStore('metadata').delete('destination');
								tx.oncomplete = () => resolve();
								tx.onabort = () => reject(tx.error);
							});
						} finally {
							db.close();
						}
						let contacted = false;
						const result = await pull(sdk.document('tasks'), async () => {
							contacted = true;
							throw Error('Should not exchange');
						});
						return [result.error?.name, contacted];
					}),
				).toEqual(['DestinationMismatch', false]);
				// An unmanaged connection cannot be forced closed by the SDK.
				const blocked = await page.evaluate(async () => {
					const url = '/client.js';
					const sdk = await import(url);
					const name = (await indexedDB.databases()).find(
						(row) => row.name !== 'unrelated',
					)!.name!;
					const db = await new Promise<IDBDatabase>((resolve, reject) => {
						const request = indexedDB.open(name);
						request.onsuccess = () => resolve(request.result);
						request.onerror = () => reject(request.error);
					});
					try {
						return (await sdk.removeDocument('tasks')).error?.message;
					} finally {
						db.close();
					}
				});
				expect(blocked).toContain('Removal pending');
				await page.evaluate(async () => {
					const url = '/client.js';
					const sdk = await import(url);
					await sdk.removeDocument('tasks');
				});
			} finally {
				server.destroy();
				await browser.close();
			}
		},
		25000,
	);
}
