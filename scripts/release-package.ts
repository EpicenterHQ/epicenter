#!/usr/bin/env bun
/** Pack locally. Only an explicit publication of a home-tested main build can write remotely. */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';

import { $ } from 'bun';

import { packages, verify } from './check-pack';

const upstream = 'https://github.com/EpicenterHQ/epicenter.git';
const registry = 'https://registry.npmjs.org';

async function pack(folder: string, dir: string) {
	const name = basename(folder);
	const { version } = await Bun.file(join(folder, 'package.json')).json();
	assert.match(version, /^0\.\d+\.\d+$/);
	const path = join(dir, `epicenter-${name}-${version}.tgz`);
	await $`bun pm pack --quiet --filename ${path}`.cwd(folder);
	return { path, ...(await verify(path, name)) };
}

export async function testedArchive(home: string, name: string, path: string) {
	const pkg = await Bun.file(join(home, 'package.json')).json();
	const pin = pkg.dependencies?.[name];
	assert(
		typeof pin === 'string' && /^\.\/vendor\/[^/\\]+\.tgz$/.test(pin),
		`Expected ${name} pinned to ./vendor/<file>.tgz in the home`,
	);
	const tested = await readFile(join(home, pin));
	assert(
		tested.equals(await readFile(path)),
		`The home's ${name} archive differs from this commit. Install and try the new candidate first.`,
	);
	return (
		'sha512-' + new Bun.CryptoHasher('sha512').update(tested).digest('base64')
	);
}

async function published(name: string) {
	const response = await fetch(`${registry}/${encodeURIComponent(name)}`, {
		headers: { 'Cache-Control': 'no-cache' },
		signal: AbortSignal.timeout(15000),
	});
	assert(response.ok, `Could not check ${name} on npm (${response.status})`);
	return (await response.json()) as {
		'dist-tags': { latest: string };
		versions: Record<string, { dist: { integrity: string } }>;
	};
}

async function release() {
	const [mode, home, ...extra] = process.argv.slice(2);
	assert(
		mode === undefined ||
			((mode === '--check' || mode === '--publish') && home && !extra.length),
		'Expected release, release --check <home> or release --publish <home>',
	);
	const folder = process.cwd();
	const name = basename(folder);
	assert(
		packages.includes(name) &&
			folder === resolve(import.meta.dir, '../packages', name),
		'Run release from packages/core or packages/ui',
	);
	const dir = await mkdtemp(join(tmpdir(), 'epicenter-release-'));
	if (mode === undefined) {
		console.log((await pack(folder, dir)).path);
		return;
	}
	try {
		assert(home);
		const sha = (await $`git rev-parse HEAD`.text()).trim();
		assert(
			!(await $`git status --porcelain --untracked-files=no`.text()).trim(),
			'Use a clean checkout',
		);
		// Exclude ignored dist files, local dependencies and untracked sources.
		await $`git archive ${sha} | tar -x -C ${dir}`.cwd(
			resolve(import.meta.dir, '..'),
		);
		await $`bun install --frozen-lockfile --ignore-scripts`.cwd(dir);
		const pkg = await pack(join(dir, 'packages', name), dir);
		const integrity = await testedArchive(home, pkg.name, pkg.path);
		const tag = `${pkg.name}@${pkg.version}`;
		console.log(`${tag} at ${sha} matches the home`);
		if (mode === '--check') return;

		const ref = `refs/tags/${tag}`;
		const refs =
			await $`git ls-remote ${upstream} refs/heads/main ${ref}`.text();
		assert(
			refs.includes(`${sha}\trefs/heads/main\n`),
			'Publish from the current upstream main commit',
		);
		assert(!refs.includes(`\t${ref}\n`), `${tag} already exists`);
		const npm = await published(pkg.name);
		if (!npm.versions[pkg.version]) {
			assert(
				Bun.semver.order(pkg.version, npm['dist-tags'].latest) > 0,
				'Choose a version newer than latest',
			);
			await $`bun publish ${pkg.path} --access public --registry ${registry}`.cwd(
				dir,
			);
		}
		// If npm succeeded but tagging failed, retry without publishing again.
		const live = await published(pkg.name);
		assert.equal(
			live.versions[pkg.version]?.dist.integrity,
			integrity,
			`Cannot confirm ${tag} on npm. No tag created.`,
		);
		await $`git push ${upstream} ${sha}:${ref}`;
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

if (import.meta.main) await release();
