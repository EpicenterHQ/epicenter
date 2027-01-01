// EPICENTER_CLOUD_DIR points to a built local scripts/cloud directory.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:https';
import { createRequire } from 'node:module';
import { createServer as probe } from 'node:net';
import { resolve, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright';

const directory = process.env.EPICENTER_CLOUD_DIR;
if (!directory || directory.includes('://'))
	throw Error(
		'Set EPICENTER_CLOUD_DIR to a local, built scripts/cloud directory',
	);
const cloud = resolve(directory) + sep;
const { Miniflare, convertV4MiniflareOptions } = createRequire(
	cloud + 'package.json',
)('miniflare');
const listen = (server) =>
	new Promise((resolve) =>
		server.listen(0, '127.0.0.1', () => resolve(server.address().port)),
	);
const name = 'zhongwen-words';

async function fixture(t, app) {
	const socket = probe();
	const port = await listen(socket);
	await new Promise((resolve) => socket.close(resolve));
	const issuer = 'http://localhost:' + port;
	const owner = randomUUID().replaceAll('-', ''),
		other = randomUUID().replaceAll('-', '');
	const inbox = new Map();
	const mf = new Miniflare({
		...convertV4MiniflareOptions({
			compatibilityDate: '2026-10-01',
			compatibilityFlags: ['nodejs_compat'],
			modules: true,
			modulesRoot: cloud,
			scriptPath: cloud + 'dist/worker.js',
			bindings: {
				BETTER_AUTH_SECRET: randomUUID(),
				BETTER_AUTH_URL: issuer,
				ADMIN_ACCOUNTS: owner,
				LOCAL_BLOB_FIXTURE: '1',
				PAID_ACCOUNTS: owner + ',' + other,
				ALLOW_SIGNUP: false,
				RESEND_API_KEY: 'fake',
				EMAIL_FROM: 'auth@example.org',
				OAUTH_APP_ORIGIN: app,
			},
			d1Databases: ['AUTH_DB', 'BUILD_DB'],
			r2Buckets: ['SITES'],
			durableObjects: {
				LIBRARY: { className: 'UserLibrary', useSQLite: true },
			},
			async outboundService(request) {
				if (request.url !== 'https://api.resend.com/emails')
					return new Response(null, { status: 500 });
				const mail = await request.json();
				inbox.set(mail.to[0], mail.text.match(/\b\d{6}\b/)[0]);
				return Response.json({ id: 'local' });
			},
		}),
		port,
		host: '127.0.0.1',
		cf: false,
		logRequests: false,
	});
	t.after(() => mf.dispose());
	await mf.ready;
	const db = await mf.getD1Database('AUTH_DB');
	for (const file of readdirSync(cloud + 'migrations')
		.filter((f) => f.endsWith('.sql'))
		.sort()) {
		const sql = readFileSync(cloud + 'migrations/' + file, 'utf8').replace(
			/--[^\n]*/g,
			'',
		);
		for (const statement of sql.split(/;\s*(?:\n|$)/))
			if (statement.trim()) await db.prepare(statement.trim()).run();
	}
	const post = async (path, body, cookie = '') => {
		const res = await fetch(issuer + path, {
			method: 'POST',
			headers: { origin: issuer, cookie, 'content-type': 'application/json' },
			body: JSON.stringify(body),
		});
		if (!res.ok) throw Error(path + ' ' + (await res.text()));
		return res;
	};
	async function login(id, user) {
		const email = user.toLowerCase() + '@example.org',
			now = new Date().toISOString();
		await db
			.prepare(
				'INSERT INTO user (id,name,email,emailVerified,createdAt,updatedAt) VALUES (?,?,?,1,?,?)',
			)
			.bind(id, user, email, now, now)
			.run();
		await post('/api/auth/email-otp/send-verification-otp', {
			email,
			type: 'sign-in',
		});
		const res = await post('/api/auth/sign-in/email-otp', {
			email,
			otp: inbox.get(email),
		});
		return res.headers
			.getSetCookie()
			.map((c) => c.split(';')[0])
			.join('; ');
	}
	const alice = await login(owner, 'Alice'),
		bob = await login(other, 'Bob');
	const { clientId } = await (
		await post('/register', { origin: app, name: 'Words' }, alice)
	).json();
	return { issuer, clientId, alice, bob, db, owner, post };
}

test('Browser SDK: consent is separate from bound document exchange', async (t) => {
	const tmp = mkdtempSync(fileURLToPath(new URL('./.tls-', import.meta.url)));
	const key = tmp + '/key',
		cert = tmp + '/cert';
	t.after(() => rmSync(tmp, { recursive: true, force: true }));
	execFileSync(
		'openssl',
		[
			'req',
			'-x509',
			'-newkey',
			'rsa:2048',
			'-nodes',
			'-keyout',
			key,
			'-out',
			cert,
			'-days',
			'1',
			'-subj',
			'/CN=127.0.0.1',
		],
		{ stdio: 'ignore' },
	);
	const sdk = readFileSync(new URL('../dist/epicenter.js', import.meta.url));
	const server = createServer(
		{ key: readFileSync(key), cert: readFileSync(cert) },
		(req, res) => {
			const path = req.url.split('?')[0];
			res.setHeader('referrer-policy', 'no-referrer');
			res.setHeader('cache-control', 'no-store');
			if (path === '/notebook.js')
				return res
					.writeHead(200, { 'content-type': 'text/javascript' })
					.end(
						readFileSync(new URL('./attachment-notebook.js', import.meta.url)),
					);
			if (path === '/sdk.js')
				return res
					.writeHead(200, { 'content-type': 'text/javascript' })
					.end(sdk);
			if (path === '/callback')
				return res
					.writeHead(200, { 'content-type': 'text/html' })
					.end('Connecting');
			if (path !== '/') return res.writeHead(404).end();
			res
				.writeHead(200, { 'content-type': 'text/html' })
				.end(
					'<script type=importmap>{"imports":{"@epicenter/browser":"/sdk.js"}}</script><script type=module>import * as sdk from "/sdk.js";import {openNotebook} from "/notebook.js";Object.assign(window,{sdk,openNotebook})</script>',
				);
		},
	);
	const app = 'https://words.example:' + (await listen(server));
	t.after(() => {
		server.close();
		server.closeAllConnections();
	});
	const primary = await fixture(t, app);
	const { issuer, clientId, alice, bob, db, owner, post } = primary;
	const allowed = new Set([app, issuer]);
	const browser = await chromium.launch({
		args: [
			'--host-resolver-rules=MAP words.example 127.0.0.1',
			'--no-proxy-server',
		],
	});
	t.after(() => browser.close());
	let documents = 0,
		me = 0;
	async function session(context, cookie, url = issuer) {
		await context.addCookies(
			cookie.split('; ').map((pair) => ({
				name: pair.split('=')[0],
				value: pair.slice(pair.indexOf('=') + 1),
				url,
			})),
		);
	}
	async function profile() {
		const context = await browser.newContext({ ignoreHTTPSErrors: true });
		context.setDefaultTimeout(6000);
		await context.route('**/*', (route) =>
			allowed.has(new URL(route.request().url()).origin)
				? route.continue()
				: route.abort(),
		);
		context.on('request', (r) => {
			const path = new URL(r.url()).pathname;
			if (path.startsWith('/v1/documents')) documents++;
			if (path === '/v1/me') me++;
		});
		await session(context, alice);
		const page = await context.newPage();
		await page.goto(app);
		return page;
	}
	async function approve(
		page,
		choice,
		expected = null,
		reconnect = false,
		server = primary,
	) {
		const { issuer, clientId } = server;
		const before = documents,
			reads = me;
		const popup = page.waitForEvent('popup');
		await page.evaluate(
			({ issuer, clientId, reconnect }) => {
				window.pending = reconnect
					? window.account.reconnect()
					: sdk.cloud.connect({ server: issuer, clientId, space: true });
			},
			{ issuer, clientId, reconnect },
		);
		const consent = await popup;
		await consent.waitForSelector('#blobs:visible');
		if (choice === 1)
			await consent.selectOption('#space', {
				label: await consent
					.locator('#space option')
					.filter({ hasText: 'Mandarin' })
					.innerText(),
			});
		else if (choice) {
			await consent.selectOption('#space', '');
			await consent.fill('#name', choice);
		}
		if (choice) await consent.check('#blobs');
		await consent.click(choice ? '#yes' : '#no');
		const result = await page.evaluate(async () => {
			const { data, error } = await window.pending;
			if (data) window.account = data.space ?? data;
			return error?.name ?? null;
		});
		assert.equal(result, expected);
		assert.equal(documents, before, 'approval must not exchange documents');
		assert.equal(me, reads + (choice ? 1 : 0));
	}
	const page = await profile();
	assert.equal(await page.evaluate(() => typeof sdk.cloud), 'object');
	assert.equal(await page.evaluate(() => typeof sdk.cloud.connect), 'function');
	await approve(page, null, 'ApprovalCancelled');
	await approve(page, 'Mandarin');
	assert.equal(await page.evaluate(() => window.account.name), 'Mandarin');
	const edit = async (page, value) =>
		page.evaluate(
			async ({ name, value }) => {
				const { data: doc } = await sdk.document(name).open();
				if (doc.collection('words').set(value, { word: value }).error)
					throw Error('edit');
				if ((await doc.close()).error) throw Error('save');
			},
			{ name, value },
		);
	const exchange = (page, op = 'sync') =>
		page.evaluate(
			async ({ name, op }) =>
				(await sdk[op](sdk.document(name), window.account)).error?.name ?? null,
			{ name, op },
		);
	const read = (page, key) =>
		page.evaluate(
			async ({ name, key }) => {
				const { data: doc } = await sdk.document(name).open();
				const word = doc.collection('words').get(key)?.fields.word;
				await doc.close();
				return word;
			},
			{ name, key },
		);
	// A notebook can arrive before its attachment. Neither selecting a file
	// nor exchanging the reference transfers the bytes to the other profile.
	const attachment = 'cover 東京';
	let transfers = 0;
	page.on('request', (request) => {
		if (new URL(request.url()).pathname.startsWith('/v1/blobs/')) transfers++;
	});
	await page.evaluate(async (id) => {
		const file = new File(['local only'], 'private.txt', {
			type: 'text/plain',
		});
		const saved = await sdk.blobs('attachments').put(id, file);
		if (saved.error) throw Error(saved.error.message);
	}, attachment);
	await edit(page, '明天');
	await edit(page, attachment);
	assert.equal(documents, 0);
	assert.equal(await exchange(page), null);
	assert.equal(documents, 2);
	const fresh = await profile();
	await approve(fresh, 1);
	assert.equal(await exchange(fresh, 'pull'), null);
	assert.equal(await read(fresh, '明天'), '明天');
	assert.equal(await read(fresh, attachment), attachment);
	assert.equal(transfers, 0);
	const remoteFile = (tab) =>
		tab.evaluate(async (id) => {
			const { data, error } = await window.account.blobs('attachments').get(id);
			if (error) throw Error(error.message);
			return data && [await data.text(), data.type, data instanceof File];
		}, attachment);
	assert.equal(await remoteFile(fresh), null);
	await page.evaluate(async (id) => {
		const { data } = await sdk.blobs('attachments').get(id);
		const result = await window.account.blobs('attachments').put(id, data);
		if (result.error) throw Error(result.error.message);
	}, attachment);
	assert.deepEqual(await remoteFile(fresh), [
		'local only',
		'text/plain',
		false,
	]);
	assert.deepEqual(
		await fresh.evaluate(
			async () => (await window.account.blobs('attachments').keys()).data,
		),
		[attachment],
	);
	assert.equal(
		await fresh.evaluate(
			async (id) => (await window.account.blobs('attachments').delete(id)).data,
			attachment,
		),
		true,
	);
	assert.equal(await remoteFile(page), null);
	assert.equal(
		await page.evaluate(
			async (id) => (await sdk.blobs('attachments').get(id)).data.text(),
			attachment,
		),
		'local only',
	);
	t.diagnostic(
		'sync sent only the reference; explicit upload, key inventory and deletion kept local bytes',
	);
	t.diagnostic('cancel, consent, /me, explicit sync, fresh-profile readback');
	const denied = async (page, error = 'DestinationMismatch') => {
		const before = documents;
		for (const op of ['pull', 'sync'])
			assert.equal(await exchange(page, op), error, op);
		assert.equal(documents, before);
	};
	const beforeFiles = transfers;
	await page.context().setOffline(true);
	const { note, id } = await page.evaluate(async () => {
		window.book = await window.openNotebook();
		const note = await window.book.write('Tokyo', 'See the receipt.');
		const id = await window.book.attach(
			note,
			new File(['train'], '切符.txt', { type: 'text/plain' }),
		);
		// Simulate interruption after the bytes committed but before the link was saved.
		const result = await sdk
			.blobs('field-notebook-files')
			.put('interrupted', new Blob(['taxi']));
		if (result.error) throw Error(result.error.message);
		await window.book.close();
		window.book = await window.openNotebook();
		return { note, id };
	});
	assert.deepEqual(await page.evaluate(() => window.book.inventory()), {
		missing: [],
		unlinked: ['interrupted'],
	});
	await page.evaluate(
		(note) => window.book.recover(note, 'interrupted', 'taxi.txt'),
		note,
	);
	await page.context().setOffline(false);
	await page.evaluate(async () => {
		window.files = await window.book.sync(window.account);
	});
	const received = await fresh.evaluate(async (note) => {
		window.book = await window.openNotebook();
		window.files = await window.book.sync(window.account);
		return window.book.read(note);
	}, note);
	assert.equal(received.body, 'See the receipt.');
	assert.equal(
		received.attachments.find((row) => row.key === id).fields.filename,
		'切符.txt',
	);
	assert.equal(transfers, beforeFiles);
	assert.deepEqual(
		(await fresh.evaluate(() => window.book.inventory())).missing.sort(),
		[id, 'interrupted'].sort(),
	);
	assert.equal(
		await fresh.evaluate((id) => window.files.download(id), id),
		false,
	);
	// The server commits, then the reply disappears. Reopening must not replay a PUT.
	let puts = 0;
	const wire = await page.context().newCDPSession(page);
	await wire.send('Fetch.enable', {
		patterns: [
			{
				urlPattern: '*/v1/blobs/field-notebook-files/*',
				requestStage: 'Response',
			},
		],
	});
	wire.on(
		'Fetch.requestPaused',
		async ({ requestId, request, responseStatusCode }) => {
			if (request.method !== 'PUT')
				return wire.send('Fetch.continueRequest', { requestId });
			puts++;
			assert.equal(responseStatusCode, 200);
			await wire.send('Fetch.failRequest', {
				requestId,
				errorReason: 'Failed',
			});
		},
	);
	await assert.rejects(page.evaluate((id) => window.files.upload(id), id));
	await page.evaluate(async () => {
		await window.book.close();
		window.book = await window.openNotebook();
		window.files = await window.book.sync(window.account);
	});
	assert.deepEqual(await page.evaluate(() => window.files.uploaded()), [id]);
	assert.equal(puts, 1);
	await wire.detach();
	assert.equal(
		await fresh.evaluate((id) => window.files.download(id), id),
		true,
	);
	await fresh.context().setOffline(true);
	assert.deepEqual(
		await fresh.evaluate(async (id) => {
			await window.book.close();
			window.book = await window.openNotebook();
			const file = await window.book.file(id);
			return [await file.text(), file.type, await window.book.inventory()];
		}, id),
		['train', 'text/plain', { missing: ['interrupted'], unlinked: [] }],
	);
	await fresh.context().setOffline(false);
	await fresh.evaluate(() => window.book.close());
	await page.evaluate(() => window.book.close());
	t.diagnostic(
		'offline notebook: recovered unlinked bytes, reconciled a lost receipt and read the downloaded file offline',
	);
	const original = await page.evaluate(() => window.account.id);
	await page.evaluate(() => window.account.disconnect());
	await denied(page, 'Aborted');
	await edit(page, '离线');
	await page.evaluate(() => localStorage.clear());
	await page.reload();
	await session(page.context(), bob);
	await approve(page, 'Mandarin');
	assert.notEqual(await page.evaluate(() => window.account.id), original);
	await denied(page);
	assert.equal(await read(page, '离线'), '离线');
	const tab = await page.context().newPage();
	await tab.goto(app);
	await session(page.context(), alice);
	await approve(tab, 1);
	await tab.evaluate(async (name) => {
		window.held = (await sdk.document(name).open()).data;
	}, name);
	await denied(page, 'DocumentBusy');
	await tab.evaluate(() => window.held.close());
	await denied(page);
	assert.equal(await exchange(tab, 'pull'), null);
	await tab.close();
	t.diagnostic(
		'local disconnect, offline edit, localStorage clear, reload, account change and competing tab',
	);
	await page.evaluate(() => {
		window.bobAccount = window.account;
	});
	await approve(page, 1, 'AccountMismatch', true);
	await denied(page);
	await approve(page, 1);
	assert.equal(await page.evaluate(() => window.account.id), original);
	let before = documents;
	const race = await page.evaluate(async () => {
		const { data: handle } = await sdk.document('race').open();
		const outcomes = await Promise.all(
			[window.account, window.bobAccount].map((peer) => sdk.pull(handle, peer)),
		);
		await handle.close();
		return outcomes.map((r) => r.error?.name ?? 'ok').sort();
	});
	assert.deepEqual(race, ['DestinationMismatch', 'ok']);
	assert.equal(documents, before + 1);
	await approve(page, 'Different');
	await denied(page);
	assert.equal(
		await page.evaluate(
			(name) =>
				sdk
					.pull(sdk.document(name), sdk.atGeneration(window.account, name, 1))
					.then((r) => r.error?.name),
			name,
		),
		'DestinationMismatch',
	);
	assert.equal(documents, before + 1);
	assert.equal(await exchange(fresh, 'pull'), 'NeedsConnection');
	await denied(fresh, 'NeedsConnection');
	t.diagnostic(
		'atomic first claim, mismatch on reconnect, space switch, generation wrapper, invalidated grant',
	);
	await approve(page, 1);
	await db
		.prepare('UPDATE cloudAccessToken SET expiresAt=? WHERE userId=?')
		.bind(Date.now() - 10000, owner)
		.run();
	assert.equal(await exchange(page), 'NeedsConnection');
	await denied(page, 'NeedsConnection');
	await approve(page, 1, null, true);
	await post('/disconnect', { clientId }, alice);
	assert.equal(await exchange(page), 'NeedsConnection');
	await approve(page, 1, null, true);
	assert.equal(await exchange(page), null);
	await approve(fresh, 1, null, true);
	assert.equal(await exchange(fresh, 'pull'), null);
	assert.equal(await read(fresh, '离线'), '离线');
	t.diagnostic(
		'expiry, server disconnect, same-destination reconnect and explicit offline edit delivery',
	);
	// Force a storage failure on first claim. A successful request within an
	// aborted transaction is not a committed binding.
	before = documents;
	assert.equal(
		await page.evaluate(async () => {
			const put = IDBObjectStore.prototype.put;
			IDBObjectStore.prototype.put = function (...args) {
				const result = put.apply(this, args);
				if (this.name === 'metadata' && args[0]?.id) this.transaction.abort();
				return result;
			};
			try {
				return (await sdk.sync(sdk.document('aborted'), window.account)).error
					?.name;
			} finally {
				IDBObjectStore.prototype.put = put;
			}
		}),
		'StorageFailed',
	);
	assert.equal(documents, before);
	assert.equal(
		await page.evaluate(async (name) => {
			const result = await sdk.sync(sdk.document(name), async () => {
				throw Error('unverified transport invoked');
			});
			return result.error?.name;
		}, name),
		'DestinationMismatch',
	);
	// Remove metadata after dispatch of the pull, before a push can start.
	await fresh.route(
		'**/v1/documents/zhongwen-words/sync',
		async (route) => {
			await fresh.evaluate(
				(name) =>
					new Promise((resolve, reject) => {
						const open = indexedDB.open('epicenter:documents:' + name);
						open.onsuccess = () => {
							const db = open.result;
							const tx = db.transaction('metadata', 'readwrite');
							tx.objectStore('metadata').delete('destination');
							tx.oncomplete = () => {
								db.close();
								resolve();
							};
							tx.onabort = () => reject(tx.error);
						};
					}),
				name,
			);
			await route.continue();
		},
		{ times: 1 },
	);
	assert.equal(await exchange(fresh), 'DestinationMismatch');
	assert.equal(documents, before + 1);
	t.diagnostic(
		'aborted claim, unverified transport and missing metadata before push all fail closed',
	);
	const home = await fixture(t, app);
	allowed.add(home.issuer);
	await page.context().clearCookies();
	await session(page.context(), home.alice, home.issuer);
	await approve(page, 'Mandarin', null, false, home);
	assert.equal(await page.evaluate(() => window.account.server), home.issuer);
	await denied(page);
	// Even the same opaque id on a different service is a different destination.
	await page.route(home.issuer + '/v1/me', async (route) => {
		const response = await fetch(home.issuer + '/v1/me', {
			headers: {
				origin: app,
				authorization: route.request().headers().authorization,
			},
			redirect: 'error',
		});
		assert.equal(response.status, 200);
		await route.fulfill({
			headers: { 'access-control-allow-origin': app },
			json: { ...(await response.json()), id: original },
		});
	});
	await approve(page, 1, null, false, home);
	assert.equal(await page.evaluate(() => window.account.id), original);
	await denied(page);
	assert.equal(
		await page.evaluate(
			async () =>
				(
					await sdk.cloud.connect({
						clientId: 'public',
						server: undefined,
						space: true,
					})
				).error.name,
		),
		'InvalidIssuer',
	);
	t.diagnostic('personal server and invalid configuration: no Cloud fallback');
});
