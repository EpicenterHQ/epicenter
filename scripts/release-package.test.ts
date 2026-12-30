import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { $ } from 'bun';

import { bunDependencies, verify } from './check-pack';
import {
	confirmIntegrity,
	publicationPlan,
	testedArchive,
} from './release-package';

test('a home must pin and install the exact bytes for the selected package', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'epicenter-home-'));
	const pkgDir = join(dir, 'pkg');
	const home = join(dir, 'home');
	const outside = join(dir, 'outside');
	try {
		const name = '@epicenter/core';
		const pin = './vendor/tried.tgz';
		const candidate = join(outside, 'candidate.tgz');
		await mkdir(pkgDir, { recursive: true });
		await mkdir(join(home, 'vendor'), { recursive: true });
		await mkdir(outside, { recursive: true });
		await Bun.write(
			join(pkgDir, 'package.json'),
			JSON.stringify({
				name,
				version: '0.5.0',
				exports: { '.': './index.js' },
			}),
		);
		await Bun.write(join(pkgDir, 'index.js'), 'export const ok = true;\n');
		await $`bun pm pack --quiet --filename ${candidate}`.cwd(pkgDir).quiet();
		await Bun.write(join(home, pin), await readFile(candidate));
		await Bun.write(
			join(home, 'package.json'),
			JSON.stringify({
				name: 'home',
				private: true,
				dependencies: { [name]: pin },
			}),
		);

		// Refuses before bun install (no bun.lock / node_modules).
		await expect(testedArchive(home, name, candidate)).rejects.toThrow(
			'bun.lock',
		);

		// Install into the home and verify it passes.
		await $`bun install`.cwd(home).quiet();
		expect(await testedArchive(home, name, candidate)).toStartWith('sha512-');
		await expect(
			testedArchive(home, '@epicenter/ui', candidate),
		).rejects.toThrow('pinned');

		// Refuses when an installed file diverges or symlinks outside the installed dir.
		const installedIndex = join(home, 'node_modules/@epicenter/core/index.js');
		const originalIndex = await readFile(installedIndex, 'utf8');
		await Bun.write(installedIndex, 'export const ok = false;\n');
		await expect(testedArchive(home, name, candidate)).rejects.toThrow(
			'differs',
		);
		const externalIndex = join(outside, 'index.js');
		await Bun.write(externalIndex, originalIndex);
		await rm(installedIndex);
		await symlink(externalIndex, installedIndex);
		await expect(testedArchive(home, name, candidate)).rejects.toThrow(
			'outside',
		);
		await rm(installedIndex);
		await Bun.write(installedIndex, originalIndex);

		// Refuses when bun.lock omits the integrity digest.
		const lockPath = join(home, 'bun.lock');
		const originalLock = await readFile(lockPath, 'utf8');
		await Bun.write(lockPath, originalLock.replace(/"sha512-[^"]+"/, '""'));
		await expect(testedArchive(home, name, candidate)).rejects.toThrow(
			'integrity',
		);
		await Bun.write(lockPath, originalLock);

		// Refuses when node_modules/<pkg> is externally linked outside the home.
		await rm(join(home, 'node_modules/@epicenter/core'), { recursive: true });
		await symlink(outside, join(home, 'node_modules/@epicenter/core'));
		await expect(testedArchive(home, name, candidate)).rejects.toThrow(
			'outside',
		);
		await $`bun install --frozen-lockfile`.cwd(home).quiet();

		// Refuses conflicting devDependencies declaration.
		await Bun.write(
			join(home, 'package.json'),
			JSON.stringify({
				name: 'home',
				private: true,
				dependencies: { [name]: pin },
				devDependencies: { [name]: 'link:../local' },
			}),
		);
		await expect(testedArchive(home, name, candidate)).rejects.toThrow(
			'devDependencies',
		);
		await Bun.write(
			join(home, 'package.json'),
			JSON.stringify({
				name: 'home',
				private: true,
				dependencies: { [name]: pin },
			}),
		);

		// Refuses when vendor archive bytes differ from candidate.
		await Bun.write(join(home, pin), 'different');
		await expect(testedArchive(home, name, candidate)).rejects.toThrow(
			'differs',
		);
	} finally {
		await rm(dir, { recursive: true, force: true });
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
		expect((await verify(path, 'core')).name).toBe('@epicenter/core');
		await write('dist/index.test.js', '');
		await pack();
		await expect(verify(path, 'core')).rejects.toThrow('Test output');
		await rm(join(dir, 'package/dist/index.test.js'));
		await write(
			'package.json',
			JSON.stringify({
				name: '@epicenter/bun',
				version: '0.2.0',
				exports: { '.': './dist/index.js' },
				dependencies: { '@epicenter/browser': '0.11.0' },
			}),
		);
		await pack();
		await expect(verify(path, 'bun')).rejects.toThrow(
			'must not depend on Browser',
		);
		await write(
			'package.json',
			JSON.stringify({
				name: '@epicenter/bun',
				version: '0.2.0',
				exports: { '.': './dist/index.js' },
				dependencies: { ...bunDependencies, '@epicenter/core': '0.0.0' },
			}),
		);
		await pack();
		await expect(verify(path, 'bun')).rejects.toThrow('exact @epicenter/core');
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

test('wait for npm to list the accepted archive', async () => {
	const results = [undefined, undefined, 'sha512-accepted'];
	let waits = 0;
	await confirmIntegrity(
		'pkg@1',
		'sha512-accepted',
		async () => results.shift(),
		async () => waits++,
	);
	expect(waits).toBe(2);
});

test('a different npm archive fails immediately', async () => {
	await expect(
		confirmIntegrity(
			'pkg@1',
			'expected',
			async () => 'other',
			async () => {
				throw Error('unexpected retry');
			},
		),
	).rejects.toThrow('Integrity mismatch');
});

test('missing metadata eventually stops without confirming the version', async () => {
	let waits = 0;
	await expect(
		confirmIntegrity(
			'pkg@1',
			'expected',
			async () => undefined,
			async () => waits++,
		),
	).rejects.toThrow('No tag created');
	expect(waits).toBe(36);
});

const candidate = {
	name: '@epicenter/browser',
	version: '0.14.0',
	integrity: 'sha512-accepted',
	path: 'browser.tgz',
};
const before = { 'dist-tags': { latest: '0.13.0' }, versions: {} };
const after = {
	'dist-tags': { latest: candidate.version },
	versions: {
		[candidate.version]: { dist: { integrity: candidate.integrity } },
	},
};

test('a retry only performs the missing release steps', () => {
	expect(publicationPlan(candidate, before, 'head')).toBe('publish');
	expect(publicationPlan(candidate, after, 'head')).toBe('tag');
	expect(publicationPlan(candidate, after, 'head', 'head')).toBe('done');
});

test('a version conflict stops the plan even when the Git tag exists', () => {
	for (const tagged of [undefined, 'head']) {
		expect(() =>
			publicationPlan(
				{ ...candidate, integrity: 'different' },
				after,
				'head',
				tagged,
			),
		).toThrow('Integrity mismatch');
	}
	expect(() => publicationPlan(candidate, before, 'head', 'head')).toThrow(
		'has a Git tag',
	);
	expect(() =>
		publicationPlan({ ...candidate, version: '0.12.0' }, before, 'head'),
	).toThrow('newer than latest');
});

test('a tag on a different commit cannot complete a retry', () => {
	expect(() => publicationPlan(candidate, after, 'head', 'other')).toThrow(
		'another commit',
	);
});
