import { afterEach, expect, test } from 'bun:test';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findHome } from './home.js';

const folders: string[] = [];
afterEach(async () => {
	for (const folder of folders.splice(0))
		await rm(folder, { recursive: true, force: true });
});

async function home(marker: unknown) {
	const folder = await realpath(
		await mkdtemp(join(tmpdir(), 'epicenter-home-')),
	);
	folders.push(folder);
	await writeFile(join(folder, 'package.json'), JSON.stringify(marker));
	return folder;
}

test('the home is the nearest package.json with an epicenter key, walking past one without', async () => {
	const folder = await home({ private: true, epicenter: { port: 4747 } });
	const app = join(folder, 'apps', 'flights');
	await mkdir(app, { recursive: true });
	await writeFile(join(app, 'package.json'), '{"name":"flights"}');
	expect(findHome(app).data).toEqual({
		folder,
		port: 4747,
		legacySchedules: true,
	});
});

test('a marker without a port it can use is refused', async () => {
	const folder = await home({ epicenter: { port: 'soon' } });
	expect(findHome(folder).error?.message).toContain('"epicenter" needs a port');
});

test('no marker above is refused', () => {
	expect(findHome('/').error?.message).toContain('No epicenter.ts');
});

test('a package.json that is not JSON is refused, not walked past to an outer home', async () => {
	const folder = await home({ epicenter: { port: 4747 } });
	const inner = join(folder, 'other');
	await mkdir(inner);
	await writeFile(join(inner, 'package.json'), '{ "epicenter": ');
	expect(findHome(inner).error?.message).toContain('is not JSON');
});

test('an ordinary project is found from a nested workspace without running its entry point', async () => {
	const outer = await home({ epicenter: { port: 5050 } });
	const folder = join(outer, 'project');
	const app = join(folder, 'apps', 'reader');
	await mkdir(app, { recursive: true });
	await writeFile(join(folder, 'package.json'), '{"private":true}');
	await writeFile(join(folder, 'epicenter.ts'), 'throw Error("do not run")');
	await writeFile(join(app, 'package.json'), '{}');
	expect(findHome(app).data).toEqual({ folder, port: 4747 });
});

test('a nested Git project never silently targets its parent, including a Git worktree', async () => {
	const outer = await home({ epicenter: { port: 5050 } });
	const inner = join(outer, 'other');
	await mkdir(inner);
	await writeFile(join(inner, '.git'), 'gitdir: /elsewhere');
	expect(findHome(inner).error?.message).toContain('No epicenter.ts');
	await writeFile(join(inner, 'epicenter.ts'), '');
	expect(findHome(inner).data).toEqual({ folder: inner, port: 4747 });
});
