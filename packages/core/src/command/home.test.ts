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

test('package manifests cannot select a home, change its port or block discovery', async () => {
	const outer = await home();
	const folder = join(outer, 'nested');
	await mkdir(folder);
	const manifest = join(folder, 'package.json');
	await writeFile(manifest, '{"epicenter":{"port":5050}}');
	expect(expectOk(findHome(folder))).toEqual({ folder: outer, port: 4747 });
	await writeFile(join(folder, 'epicenter.ts'), '');
	expect(expectOk(findHome(folder))).toEqual({ folder, port: 4747 });
	await writeFile(manifest, '{');
	expect(expectOk(findHome(folder, 5180))).toEqual({ folder, port: 5180 });
});

test('a directory named epicenter.ts stops discovery before an outer home', async () => {
	const folder = join(await home(), 'nested');
	await mkdir(join(folder, 'epicenter.ts'), { recursive: true });
	expect(expectErr(findHome(folder)).message).toContain('must be a file');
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
