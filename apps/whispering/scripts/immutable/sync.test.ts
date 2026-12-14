import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import {
	copyFileSync,
	cpSync,
	existsSync,
	readFileSync,
	renameSync,
	unlinkSync,
	writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { withDictations } from '../../collection/epicenter.ts';
import { openStore } from './store.ts';
import { connection, serve, sync } from './sync.ts';
import { trial } from './trial.ts';

const passage = {
	body: '---\r\nAn idea for an essay. 你好 👋\n',
	recordedAt: '2026-12-14T08:12:00.000Z',
};

test('offline save survives restart, reaches another device once and leaves earlier copies private', async () => {
	using f = trial();
	using home = openStore(f.home);
	using desktop = openStore(f.desktop);
	desktop.connect(home.authorize());
	let shared: string;
	let privateId: string;
	{
		using laptop = openStore(f.laptop);
		privateId = laptop.save(passage);
		// A preview copy even has the same ID and bytes on both sides.
		copyFileSync(laptop.file(privateId), home.file(privateId));
		laptop.connect(home.authorize());
		shared = laptop.save(passage);
	}
	using laptop = openStore(f.laptop);
	await using server = serve(home);
	expect((await sync(laptop, server.url)).uploaded).toEqual([shared]);
	expect((await sync(desktop, server.url)).downloaded).toEqual([shared]);
	expect(await sync(laptop, server.url)).toEqual({
		uploaded: [],
		downloaded: [],
		review: [],
	});
	expect(existsSync(desktop.file(privateId))).toBe(false);
	expect(readFileSync(desktop.file(shared))).toEqual(
		readFileSync(laptop.file(shared)),
	);
	const record = await withDictations(f.desktop, (r) => r.get(shared));
	expect(record.data).toMatchObject(passage);
	desktop.remove(shared);
	await sync(desktop, server.url);
	await sync(laptop, server.url);
	expect(laptop.read(shared)?.deleted).toBe(true);
	expect(existsSync(laptop.file(shared))).toBe(false);
	expect(existsSync(laptop.file(privateId))).toBe(true);
	expect(existsSync(home.file(privateId))).toBe(true);
});

test('a lost acknowledgment costs one comparison, even across multiple pages', async () => {
	using f = trial();
	using home = openStore(f.home);
	using laptop = openStore(f.laptop);
	using other = openStore(f.desktop);
	laptop.connect(home.authorize());
	other.connect(home.authorize());
	await using server = serve(home);
	const id = laptop.save(passage);
	const first = laptop.read(id);
	if (!first) throw Error('Missing save');
	const remote = connection(laptop, server.url);
	await remote.apply(first); // Discard the reply before the next comparison.
	for (let n = 0; n < 34; n++) laptop.save({ body: String(n) });
	expect((await sync(laptop, server.url)).uploaded).toHaveLength(34);
	expect((await sync(other, server.url)).downloaded).toHaveLength(35);
	expect((await sync(other, server.url)).downloaded).toEqual([]);
	expect((await remote.apply(first)).review).toBe(false);
	expect(
		(await remote.apply({ ...first, digest: '0'.repeat(64) })).review,
	).toBe(true);
	expect(home.read(id)?.text).toBe(first.text);
}, 15000);

test('retire before arrival, then reject late uploads and stale downloads', async () => {
	using f = trial();
	using home = openStore(f.home);
	using laptop = openStore(f.laptop);
	using other = openStore(f.desktop);
	laptop.connect(home.authorize());
	other.connect(home.authorize());
	await using server = serve(home);
	const id = laptop.save(passage);
	const late = laptop.read(id);
	if (!late) throw Error('Missing save');
	laptop.remove(id);
	await sync(laptop, server.url);
	const remote = connection(laptop, server.url);
	expect((await remote.apply(late)).deleted).toBe(true);
	expect(existsSync(home.file(id))).toBe(false);
	await sync(other, server.url);
	expect(other.apply(late).deleted).toBe(true);
	expect(existsSync(other.file(id))).toBe(false);
});

test('a private annotation pauses one ID, survives deletion and never crosses the wire', async () => {
	using f = trial();
	using home = openStore(f.home);
	using laptop = openStore(f.laptop);
	laptop.connect(home.authorize());
	await using server = serve(home);
	const id = laptop.save(passage);
	await sync(laptop, server.url);
	const path = laptop.file(id);
	const annotated = readFileSync(path, 'utf8').replace(
		'---\n',
		'---\nprivate: "For me"\n',
	);
	writeFileSync(path, annotated);
	const second = laptop.save({ body: 'Still deliver me.' });
	expect(await sync(laptop, server.url)).toMatchObject({
		review: [id],
		uploaded: [second],
	});
	expect(readFileSync(home.file(id), 'utf8')).not.toContain('private');
	home.remove(id);
	expect((await sync(laptop, server.url)).review).toEqual([id]);
	expect(laptop.read(id)).toMatchObject({ review: true, deleted: true });
	expect(readFileSync(path, 'utf8')).toBe(annotated);
});

test('a missing file is neither a remote deletion nor permission to republish', async () => {
	using f = trial();
	using home = openStore(f.home);
	using laptop = openStore(f.laptop);
	laptop.connect(home.authorize());
	await using server = serve(home);
	const id = laptop.save(passage);
	await sync(laptop, server.url);
	unlinkSync(home.file(id));
	expect((await sync(laptop, server.url)).review).toEqual([id]);
	expect(existsSync(home.file(id))).toBe(false);
	expect(laptop.read(id)?.deleted).toBe(false);
	laptop.remove(id);
	await sync(laptop, server.url);
	expect(home.read(id)?.deleted).toBe(true);
});

test('recover interrupted file publication and retirement from the committed metadata', () => {
	using f = trial();
	using home = openStore(f.home);
	let id: string;
	{
		using laptop = openStore(f.laptop);
		laptop.connect(home.authorize());
		id = laptop.save(passage);
		renameSync(laptop.file(id), join(f.laptop, '.epicenter', `${id}.part`));
	}
	{
		using laptop = openStore(f.laptop);
		expect(laptop.read(id)?.text).toEndWith(passage.body);
	}
	{
		using db = new Database(join(f.laptop, '.epicenter/dictations.sqlite'));
		db.run('INSERT INTO retired VALUES (?)', [id]);
	}
	using laptop = openStore(f.laptop);
	expect(laptop.read(id)?.deleted).toBe(true);
	expect(existsSync(laptop.file(id))).toBe(false);
	expect(
		readFileSync(join(f.laptop, '.epicenter', `${id}.trash.md`), 'utf8'),
	).toEndWith(passage.body);
});

test('disconnect stops the old session, keeps files and excludes saves made while disconnected', async () => {
	using f = trial();
	using home = openStore(f.home);
	using laptop = openStore(f.laptop);
	const firstToken = home.authorize();
	laptop.connect(firstToken);
	await using server = serve(home);
	const before = laptop.save(passage);
	const session = connection(laptop, server.url);
	laptop.disconnect();
	const privateId = laptop.save(passage);
	await expect(session.page('')).rejects.toThrow('Disconnected');
	await expect(sync(laptop, server.url)).rejects.toThrow('Disconnected');
	expect(readFileSync(laptop.file(before), 'utf8')).toEndWith(passage.body);
	expect(home.page('')).toEqual([]);
	// Explicitly rejoin the same home. Revoking the old token disables that device.
	home.revoke(firstToken);
	laptop.connect(firstToken);
	await expect(sync(laptop, server.url)).rejects.toThrow('refused');
	laptop.connect(home.authorize());
	expect((await sync(laptop, server.url)).uploaded).toEqual([before]);
	expect(existsSync(home.file(privateId))).toBe(false);
});

test('a different home cannot receive or supply passages, even with an accepted token', async () => {
	using f = trial();
	using other = trial();
	using home = openStore(other.home);
	using laptop = openStore(f.laptop);
	laptop.connect(home.authorize());
	laptop.save(passage);
	await using server = serve(home);
	await expect(sync(laptop, server.url)).rejects.toThrow('refused');
	expect(home.page('')).toEqual([]);
});

test('a surviving tombstone repairs an older home backup before a stale device rejoins', async () => {
	using f = trial();
	using laptop = openStore(f.laptop);
	using stale = openStore(f.desktop);
	const backup = join(f.home, '..', 'before-delete');
	let id: string;
	{
		using home = openStore(f.home);
		laptop.connect(home.authorize());
		stale.connect(home.authorize());
		id = laptop.save(passage);
		await using server = serve(home);
		await sync(laptop, server.url);
		await sync(stale, server.url);
	}
	cpSync(f.home, backup, { recursive: true });
	{
		using home = openStore(f.home);
		await using server = serve(home);
		laptop.remove(id);
		await sync(laptop, server.url);
		expect(home.read(id)?.deleted).toBe(true);
	}
	renameSync(f.home, join(f.home, '..', 'after-delete'));
	renameSync(backup, f.home);
	using restored = openStore(f.home);
	expect(restored.read(id)?.deleted).toBe(false);
	await using server = serve(restored);
	await sync(laptop, server.url);
	await sync(stale, server.url);
	expect(restored.read(id)?.deleted).toBe(true);
	expect(stale.read(id)?.deleted).toBe(true);
	expect(existsSync(stale.file(id))).toBe(false);
});

test('a changed offline save is never uploaded, and an unrelated same-ID file is never adopted', async () => {
	using f = trial();
	using home = openStore(f.home);
	using laptop = openStore(f.laptop);
	laptop.connect(home.authorize());
	const changed = laptop.save(passage);
	writeFileSync(laptop.file(changed), 'private replacement');
	const collision = laptop.save(passage);
	copyFileSync(laptop.file(collision), home.file(collision));
	await using server = serve(home);
	expect((await sync(laptop, server.url)).review.sort()).toEqual(
		[changed, collision].sort(),
	);
	expect(home.page('')).toEqual([]);
	expect(existsSync(home.file(changed))).toBe(false);
	laptop.remove(collision);
	expect((await sync(laptop, server.url)).review).toContain(collision);
	expect(existsSync(home.file(collision))).toBe(true);
});

test('an interrupted transfer can finish from identical staged bytes, never different ones', async () => {
	using f = trial();
	using home = openStore(f.home);
	using laptop = openStore(f.laptop);
	laptop.connect(home.authorize());
	const a = laptop.save(passage);
	const b = laptop.save(passage);
	const part = (id: string) => join(f.home, '.epicenter', `${id}.part`);
	copyFileSync(laptop.file(a), part(a));
	writeFileSync(part(b), 'unrecognized contents');
	await using server = serve(home);
	expect(await sync(laptop, server.url)).toMatchObject({
		uploaded: [a],
		review: [b],
	});
	expect(existsSync(part(a))).toBe(false);
	expect(existsSync(home.file(b))).toBe(false);
	expect(readFileSync(part(b), 'utf8')).toBe('unrecognized contents');
});
