import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { $ } from 'bun';

import { verify } from './check-pack';
import { testedArchive } from './release-package';

test('a home must pin the same bytes for the selected package', async () => {
	const home = await mkdtemp(join(tmpdir(), 'epicenter-home-'));
	try {
		const name = '@epicenter/core';
		const candidate = join(home, 'candidate.tgz');
		const pin = './vendor/tried.tgz';
		await Bun.write(candidate, 'tested');
		await Bun.write(
			join(home, 'package.json'),
			JSON.stringify({ dependencies: { [name]: pin } }),
		);
		await Bun.write(join(home, pin), 'tested');
		expect(await testedArchive(home, name, candidate)).toStartWith('sha512-');
		await expect(
			testedArchive(home, '@epicenter/ui', candidate),
		).rejects.toThrow('pinned');
		await Bun.write(join(home, pin), 'different');
		await expect(testedArchive(home, name, candidate)).rejects.toThrow(
			'differs',
		);
	} finally {
		await rm(home, { recursive: true, force: true });
	}
});

test('check the package identity, release notes and shipped files inside the archive', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'epicenter-pack-test-'));
	const path = join(dir, 'actual.tgz');
	const write = (file: string, value: string) =>
		Bun.write(join(dir, 'package', file), value);
	const pack = () => $`tar -czf ${path} package`.cwd(dir);
	try {
		await write(
			'package.json',
			JSON.stringify({
				name: '@epicenter/ui',
				version: '0.2.0',
				exports: { '.': './dist/index.js' },
			}),
		);
		await write('dist/index.js', 'export {};');
		await write('CHANGELOG.md', '## 0.1.0');
		await pack();
		await expect(verify(path, 'ui')).rejects.toThrow('changelog');
		await write('CHANGELOG.md', '## 0.2.0 (2026-12-01)');
		await pack();
		await expect(verify(path, 'core')).rejects.toThrow('wrong package');
		expect((await verify(path, 'ui')).name).toBe('@epicenter/ui');
		await write(
			'package.json',
			JSON.stringify({
				name: '@epicenter/core',
				version: '0.2.0',
				exports: { '.': './dist/index.js' },
				bin: { epicenter: './dist/index.js' },
			}),
		);
		await pack();
		await expect(verify(path, 'core')).rejects.toThrow('home/index.html');
		await write(
			'dist/home/index.html',
			'<script src="/apps/home.ui/assets/app.js"></script>',
		);
		await pack();
		await expect(verify(path, 'core')).rejects.toThrow('assets/app.js');
		await write('dist/home/assets/app.js', 'export {};');
		await pack();
		expect((await verify(path, 'core')).name).toBe('@epicenter/core');
		await write('dist/index.test.js', '');
		await pack();
		await expect(verify(path, 'core')).rejects.toThrow('Test output');
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test('the merge check refuses an accidentally public app or crate', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'epicenter-private-'));
	const check = () =>
		$`bun ${join(import.meta.dir, 'check-pack.ts')}`.cwd(dir).quiet().nothrow();
	try {
		await $`git init -q`.cwd(dir);
		await Bun.write(join(dir, 'package.json'), '{"private":true}');
		const app = join(dir, 'apps/example/package.json');
		await Bun.write(app, '{}');
		expect((await check()).stderr.toString()).toContain('must be private');
		await Bun.write(app, '{"private":true}');
		await Bun.write(
			join(dir, 'apps/example/Cargo.toml'),
			'[package]\nname="example"',
		);
		await $`git add -- apps/example/Cargo.toml`.cwd(dir);
		expect((await check()).stderr.toString()).toContain('publish = false');
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
