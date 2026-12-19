import { afterEach, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, statSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { prepareEpicenter, replaceFile } from './disk.js';
import { type EpicenterPaths, epicenterPaths } from './index.js';
import { builtUi } from './paths.js';

const homes: string[] = [];
afterEach(async () => {
	for (const home of homes.splice(0))
		await rm(home, { recursive: true, force: true });
});
async function tempFolder() {
	const home = await mkdtemp(join(tmpdir(), 'disk-'));
	homes.push(home);
	return home;
}

test('.epicenter is private and ignored by Git, and repairs an older one', async () => {
	const home = await tempFolder();
	mkdirSync(join(home, '.epicenter'));
	chmodSync(join(home, '.epicenter'), 0o755);
	const { tmp } = prepareEpicenter(home);
	expect(tmp).toBe(join(home, '.epicenter', 'tmp'));
	expect(statSync(tmp).isDirectory()).toBe(true);
	expect(statSync(join(home, '.epicenter')).mode & 0o777).toBe(0o700);
	expect(await readFile(join(home, '.epicenter/.gitignore'), 'utf8')).toBe(
		'*\n',
	);
});

test('an existing .gitignore is kept', async () => {
	const home = await tempFolder();
	mkdirSync(join(home, '.epicenter'));
	await Bun.write(join(home, '.epicenter/.gitignore'), '*\n!keep\n');
	prepareEpicenter(home);
	expect(await readFile(join(home, '.epicenter/.gitignore'), 'utf8')).toBe(
		'*\n!keep\n',
	);
});

test('replaceFile makes its folder, replaces text or bytes, and leaves no temporary file', async () => {
	const folder = join(await tempFolder(), 'codex/drafts');
	replaceFile(join(folder, 'a.md'), 'first');
	replaceFile(join(folder, 'a.md'), 'second');
	replaceFile(join(folder, 'log.bin'), new Uint8Array([1, 2]));
	expect(await readFile(join(folder, 'a.md'), 'utf8')).toBe('second');
	expect(await readFile(join(folder, 'log.bin'))).toEqual(Buffer.from([1, 2]));
	expect(await readdir(join(folder, '.tmp'))).toEqual([]);
});

test('a failed replaceFile keeps the old file and leaves no temporary file', async () => {
	const home = await tempFolder();
	const blocked = join(home, 'blocked');
	mkdirSync(blocked);
	expect(() => replaceFile(blocked, 'x', join(home, 'held'))).toThrow();
	expect(statSync(blocked).isDirectory()).toBe(true);
	expect(await readdir(join(home, 'held'))).toEqual([]);
});

test('installation paths resolve from the supplied home without creating it', async () => {
	const parent = await tempFolder();
	const home = join(parent, 'new home');
	const paths: EpicenterPaths = epicenterPaths(relative(process.cwd(), home));
	const root = join(home, '.epicenter');
	expect(paths.root).toBe(root);
	expect(paths.app('mail-2')).toBe(join(root, 'apps', 'mail-2'));
	expect(Object.keys(paths).sort()).toEqual(['app', 'root']);
	expect(builtUi(home, 'mail-2')).toBe(join(root, 'ui', 'mail-2'));
	expect(await readdir(parent)).toEqual([]);
});

test('private state and built UIs accept only valid app names', () => {
	const paths = epicenterPaths(import.meta.dir);
	for (const name of ['', '..', '../mail', 'a/b', 'a\\b', 'Mail', 'then']) {
		expect(() => paths.app(name)).toThrow('Invalid app name');
		expect(() => builtUi(import.meta.dir, name)).toThrow('Invalid app name');
	}
});
