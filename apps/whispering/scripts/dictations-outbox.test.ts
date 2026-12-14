import { expect, test } from 'bun:test';
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { timeId } from '@epicenter/core';
import { connect } from '@epicenter/core/browser';
import { expectOk } from 'wellcrafted/testing';
import { withDictations } from '../collection/epicenter.ts';
import type { archiveTrial } from './dictations-outbox.ts';

const modulePath = join(import.meta.dir, 'dictations-outbox.ts');

function workspace() {
	const root = mkdtempSync(join(tmpdir(), 'saved-text-'));
	return {
		studio: join(root, 'Studio'),
		replacement: join(root, 'Cloud'),
		[Symbol.dispose]() {
			rmSync(root, { force: true, recursive: true });
		},
	};
}

async function serve(folder: string) {
	mkdirSync(folder, { recursive: true });
	writeFileSync(
		join(folder, 'epicenter.ts'),
		`import {archiveTrial} from ${JSON.stringify(modulePath)}; export default archiveTrial(import.meta.dir);`,
	);
	const portProbe = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		fetch: () => new Response(),
	});
	const port = String(portProbe.port);
	await portProbe.stop(true);
	const url = `http://127.0.0.1:${port}`;
	const bin = join(
		import.meta.dir,
		'../node_modules/@epicenter/core/dist/command/bin.js',
	);
	const child = Bun.spawn(
		[
			process.execPath,
			'--no-env-file',
			'--no-install',
			bin,
			'--port',
			port,
			'serve',
		],
		{ cwd: folder, stdout: 'ignore', stderr: 'ignore' },
	);
	async function stop() {
		child.kill();
		await child.exited;
	}
	try {
		const client = connect<ReturnType<typeof archiveTrial>>({ url }).dictations;
		for (let n = 0; n < 100 && child.exitCode === null; n++) {
			const reply = await client.link({ origin: url });
			if (reply.data)
				return {
					url,
					homeId: reply.data.split('#')[1] ?? '',
					client,
					[Symbol.asyncDispose]: stop,
				};
			await Bun.sleep(30);
		}
		throw Error('Trial home failed to start.');
	} catch (error) {
		await stop();
		throw error;
	}
}

const words = {
	body: 'Meet me at nine.',
	recordedAt: '2026-12-14T08:12:00.000Z',
};

test('a retry after a move preserves edits and deletions, including when the first reply was lost', async () => {
	using f = workspace();
	const edited = timeId(),
		removed = timeId();
	let homeId: string;
	{
		await using host = await serve(f.studio);
		homeId = host.homeId;
		for (const id of [edited, removed]) {
			await host.client.receive({ homeId, id, ...words });
		}
		expectOk(
			await withDictations(f.studio, (r) =>
				r.patch(edited, { body: 'Meet me at ten.' }),
			),
		);
		expectOk(await withDictations(f.studio, (r) => r.delete(removed)));
	}
	renameSync(f.studio, f.replacement);
	await using moved = await serve(f.replacement);
	expect(moved.homeId).toBe(homeId);
	await using other = await serve(f.studio);
	expect(
		(await other.client.receive({ id: edited, homeId, ...words })).error,
	).toBeTruthy();
	expect(await withDictations(f.studio, (r) => r.list())).toHaveLength(0);
	for (const id of [edited, removed]) {
		const receipt = expectOk(await moved.client.check({ homeId, id }));
		expect(receipt.digest).toBeString();
		expect(receipt.deleted).toBe(id === removed);
		expect(
			expectOk(await moved.client.receive({ homeId, id, ...words })),
		).toEqual(receipt);
	}
	expect(
		expectOk(await withDictations(f.replacement, (r) => r.get(edited)))?.body,
	).toBe('Meet me at ten.');
	expect(
		expectOk(await withDictations(f.replacement, (r) => r.get(removed))),
	).toBeUndefined();
}, 15000);

test('an interrupted write is acknowledged only when the reserved content still matches', async () => {
	using f = workspace();
	await using host = await serve(f.studio);
	const { homeId, client } = host;
	const original = timeId();
	const hash = expectOk(
		await client.receive({ id: original, homeId, ...words }),
	).digest;
	for (const state of ['matching', 'edited', 'missing', 'unrelated']) {
		const id = timeId();
		await withDictations(f.studio, async (r, db) => {
			if (state !== 'missing')
				expectOk(
					await r.create(id, {
						...words,
						body: state === 'edited' ? 'Correction.' : words.body,
					}),
				);
			if (state !== 'unrelated')
				db.run('INSERT INTO incoming VALUES (?,?)', [id, hash]);
			db.run('COMMIT');
		});
		const result = expectOk(await client.check({ id, homeId }));
		expect(result.available).toBe(false);
		expect(result.digest).toBe(state === 'matching' ? hash : null);
		expect(expectOk(await client.receive({ id, homeId, ...words }))).toEqual(
			result,
		);
	}
});

test('concurrent requests store one exact body and cannot replace it with another', async () => {
	using f = workspace();
	await using host = await serve(f.studio);
	const { homeId, client } = host;
	const id = timeId();
	const body = '---\r\n你好 👋\n\n';
	const data = {
		id,
		homeId,
		body,
		recordedAt: '2026-12-14T09:12:00.000+01:00',
	};
	const results = await Promise.all([
		client.receive(data),
		client.receive(data),
	]);
	expect(expectOk(results[0]).digest).toBeString();
	expect(expectOk(results[1])).toEqual(expectOk(results[0]));
	expect(
		(await client.receive({ ...data, body: 'Different' })).error,
	).toBeTruthy();
	expect(
		readFileSync(join(f.studio, 'data/dictations', `${id}.md`), 'utf8'),
	).toEndWith(body);
	expect(await withDictations(f.studio, (r) => r.list())).toHaveLength(1);
});
