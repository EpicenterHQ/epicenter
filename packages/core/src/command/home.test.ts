import { afterEach, expect, test } from 'bun:test';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expectErr, expectOk } from 'wellcrafted/testing';
import { findHome } from './home.js';

const folders: string[] = [];
afterEach(async () => {
	for (const folder of folders.splice(0))
		await rm(folder, { recursive: true, force: true });
});

async function home() {
	const folder = await realpath(
		await mkdtemp(join(tmpdir(), 'epicenter-home-')),
	);
	folders.push(folder);
	await writeFile(join(folder, 'epicenter.ts'), 'throw Error("do not run")');
	return folder;
}

test('a retired port setting cannot silently select the default port or an outer home', async () => {
	const outer = await home();
	const folder = join(outer, 'old');
	await mkdir(folder);
	await writeFile(join(folder, 'package.json'), '{"epicenter":{"port":5050}}');
	expect(expectErr(findHome(folder)).message).toContain('--port');
	await writeFile(join(folder, 'epicenter.ts'), '');
	expect(expectErr(findHome(folder)).message).toContain('--port');
});

test('no entry point above is refused', () => {
	expect(expectErr(findHome('/')).message).toContain('No epicenter.ts');
});

test('a package.json that is not JSON is refused, not walked past to an outer home', async () => {
	const folder = await home();
	const inner = join(folder, 'other');
	await mkdir(inner);
	await writeFile(join(inner, 'package.json'), '{ "epicenter": ');
	expect(expectErr(findHome(inner)).message).toContain('is not JSON');
});

test('an ordinary project is found from a nested workspace without running its entry point', async () => {
	const outer = await home();
	const folder = join(outer, 'project');
	const app = join(folder, 'apps', 'reader');
	await mkdir(app, { recursive: true });
	await writeFile(join(folder, 'package.json'), '{"private":true}');
	await writeFile(join(folder, 'epicenter.ts'), 'throw Error("do not run")');
	await writeFile(join(app, 'package.json'), '{}');
	expect(expectOk(findHome(app))).toEqual({ folder, port: 4747 });
});

test('a nested Git project never silently targets its parent, including a Git worktree', async () => {
	const outer = await home();
	const inner = join(outer, 'other');
	await mkdir(inner);
	await writeFile(join(inner, '.git'), 'gitdir: /elsewhere');
	expect(expectErr(findHome(inner)).message).toContain('No epicenter.ts');
	await writeFile(join(inner, 'epicenter.ts'), '');
	expect(expectOk(findHome(inner))).toEqual({ folder: inner, port: 4747 });
});
