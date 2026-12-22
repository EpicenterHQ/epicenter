import { afterEach, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { selfArguments } from './restart.js';

const homes: string[] = [];
afterEach(async () => {
	for (const home of homes.splice(0))
		await rm(home, { recursive: true, force: true });
});

/** How the home's service job started serve: Bun put the bin link's real path, an old version's, in argv[1]. */
const started = {
	argv: [
		'bun',
		'/home/node_modules/.bun/@epicenter+core@0.2.0/bin.js',
		'serve',
	],
	execArgv: ['--no-install'],
};

test("a restart runs the home's installed epicenter, not the version serve started with", async () => {
	const home = await mkdtemp(join(tmpdir(), 'epicenter-restart-'));
	homes.push(home);
	await mkdir(join(home, 'node_modules', '.bin'), { recursive: true });
	await writeFile(join(home, 'node_modules', '.bin', 'epicenter'), '');
	expect(selfArguments(home, started)).toEqual([
		'--no-install',
		join(home, 'node_modules', '.bin', 'epicenter'),
		'serve',
	]);
});

test('a home with no installed epicenter restarts the bin serve started with', async () => {
	const home = await mkdtemp(join(tmpdir(), 'epicenter-restart-'));
	homes.push(home);
	expect(selfArguments(home, started)).toEqual([
		'--no-install',
		'/home/node_modules/.bun/@epicenter+core@0.2.0/bin.js',
		'serve',
	]);
});
