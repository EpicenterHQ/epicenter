import { expect, test } from 'bun:test';

import * as Y from '@y/y';
import { chromium, webkit } from 'playwright';

import type {
	Account,
	ConfirmationRequired,
	LocalDocument,
} from '../src/index.js';

declare global {
	interface Window {
		tasks: LocalDocument;
		stale: LocalDocument;
		choice: ConfirmationRequired;
		account: Account;
	}
}
const site = 'https://document.example';
const issuer = 'https://account.example';
for (const engine of [chromium, webkit]) {
	test(
		engine.name() +
			' keeps one offline copy through confirmation, reconnect and cross-tab removal',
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
					if (pathname === '/connect')
						return route.fulfill({
							contentType: 'text/html',
							body: `<script>
 addEventListener('message',e=>{
 opener.postMessage({type:'epicenter:connected',id:'app-${user.repeat(32)}',token:'test',expires:Date.now()+600000,data:true},e.origin)
 window.close()
 })
 opener.postMessage('epicenter:ready','${site}')
 </script>`,
						});
					const headers = {
						'access-control-allow-origin': site,
						'access-control-allow-headers': 'content-type, authorization',
						'access-control-allow-methods': 'POST',
					};
					if (req.method() === 'OPTIONS')
						return route.fulfill({ headers, status: 204 });
					if (req.headers().authorization !== 'Bearer test')
						return route.fulfill({ headers, status: 403 });
					if (pathname === '/v1/collections')
						return route.fulfill({
							headers,
							json: [
								{ kind: 'document', collection: 'tasks' },
								{ kind: 'records', collection: 'files' },
							],
						});
					if (pathname !== '/v1/sync') return route.abort();
					const { collection, stateVector, update } = req.postDataJSON();
					requests.push(collection + (update ? ':push' : ':pull'));
					if (update) Y.applyUpdateV2(server, Buffer.from(update, 'base64'));
					return route.fulfill({
						headers,
						json: {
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
					const { local } = await import(url);
					Object.assign(window, { stale: await local.document('tasks') });
				});
				await page.evaluate(async () => {
					const url = '/client.js';
					await import(url);
				});
				await context.setOffline(true);
				await page.evaluate(async () => {
					const url = '/client.js';
					const { local } = await import(url);
					const tasks = await local.document('tasks');
					await tasks.set('one', { fields: {}, body: 'offline' });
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
						const { local, connect, pull, ConfirmationRequired } = await import(
							url
						);
						const tasks = await local.document('tasks');
						const account = await connect(issuer);
						try {
							await pull(tasks, account);
							return false;
						} catch (error) {
							if (!(error instanceof ConfirmationRequired)) throw error;
							Object.assign(window, { choice: error, account, tasks });
							return true;
						}
					}, issuer);
				// The second tab opened before the edit. Its in-memory copy is still empty.
				expect(await ask(other)).toBe(true);
				expect(await ask(page)).toBe(true);
				expect(requests).toEqual([]);
				expect(
					await page.evaluate(async () => {
						const url = '/client.js';
						const { local, sync } = await import(url);
						const { choice, account, tasks } = window;
						await choice.approve();
						await sync(tasks, account);
						const names = await account.documents();
						account.disconnect();
						const stopped = await sync(tasks, account).then(
							() => false,
							() => true,
						);
						await tasks.set('one', { body: 'after disconnect' });
						return [
							tasks === (await local.document('tasks')),
							await local.documents(),
							names,
							stopped,
							(await indexedDB.databases()).length,
						];
					}),
				).toEqual([true, ['tasks'], ['tasks'], true, 2]);
				expect(requests).toEqual(['tasks:pull', 'tasks:push']);
				expect(
					await other.evaluate(() =>
						window.choice.approve().then(
							() => false,
							() => true,
						),
					),
				).toBe(true);
				await page.reload();
				await page.evaluate(async () => {
					const url = '/client.js';
					await import(url);
				});
				await context.setOffline(true);
				expect(
					await page.evaluate(async () => {
						const url = '/client.js';
						const { local } = await import(url);
						return (await local.document('tasks')).get('one').body;
					}),
				).toBe('after disconnect');
				await context.setOffline(false);
				expect(
					await page.evaluate(async (issuer) => {
						const url = '/client.js';
						const { local, connect, pull } = await import(url);
						const tasks = await local.document('tasks');
						await pull(tasks, await connect(issuer));
						return tasks.get('one').body;
					}, issuer),
				).toBe('after disconnect');
				user = 'b';
				expect(await ask(other)).toBe(true);
				expect(requests).toEqual(['tasks:pull', 'tasks:push', 'tasks:pull']);
				await page.evaluate(async () => {
					const url = '/client.js';
					const { local } = await import(url);
					await local.removeDocument('tasks');
				});
				expect(
					await other.evaluate(async () => {
						const url = '/client.js';
						const { local } = await import(url);
						const { stale, choice } = window;
						return [
							await stale.delete('one').then(
								() => false,
								() => true,
							),
							await choice.approve().then(
								() => false,
								() => true,
							),
							await local.documents(),
							(await indexedDB.databases()).map((row) => row.name),
						];
					}),
				).toEqual([true, true, [], ['unrelated']]);
				user = 'a';
				expect(
					await page.evaluate(async (issuer) => {
						const url = '/client.js';
						const { local, connect, pull } = await import(url);
						const tasks = await local.document('tasks');
						const before = tasks.entries();
						await pull(tasks, await connect(issuer));
						return [before, tasks.get('one').body];
					}, issuer),
				).toEqual([[], 'offline']);
				// An unmanaged connection cannot be forced closed by the SDK.
				const blocked = await page.evaluate(async () => {
					const url = '/client.js';
					const { local } = await import(url);
					const name = (await indexedDB.databases()).find(
						(row) => row.name !== 'unrelated',
					)!.name!;
					const db = await new Promise<IDBDatabase>((resolve, reject) => {
						const request = indexedDB.open(name);
						request.onsuccess = () => resolve(request.result);
						request.onerror = () => reject(request.error);
					});
					try {
						await local.removeDocument('tasks');
						return 'reported success';
					} catch (error) {
						return String(error);
					} finally {
						db.close();
					}
				});
				expect(blocked).toContain('Removal pending');
				await page.evaluate(async () => {
					const url = '/client.js';
					const { local } = await import(url);
					await local.removeDocument('tasks');
				});
			} finally {
				server.destroy();
				await browser.close();
			}
		},
		25000,
	);
}
