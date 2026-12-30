#!/usr/bin/env bun
/** Check the archives consumers install and keep everything else private. */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { $ } from 'bun';

import { workspaces } from '../package.json';
import { version as coreVersion } from '../packages/core/package.json';

export const bunDependencies = {
	'@epicenter/core': coreVersion,
};

export const packages = ['core', 'ui', 'browser', 'bun'];

async function checkVisibility() {
	const manifests = ['package.json'];
	for (const pattern of workspaces.packages)
		manifests.push(...new Bun.Glob(`${pattern}/package.json`).scanSync());
	for (const path of manifests) {
		const pkg = await Bun.file(path).json();
		const name = packages.find((n) => path === `packages/${n}/package.json`);
		if (name) {
			assert.equal(pkg.name, `@epicenter/${name}`, path);
			assert.equal(pkg.publishConfig?.access, 'public', path);
		} else assert.equal(pkg.private, true, `${path} must be private`);
	}
	for await (const path of $`git ls-files Cargo.toml '*/Cargo.toml'`.lines()) {
		if (!path) continue;
		const cargo = Bun.TOML.parse(await Bun.file(path).text());
		if ('package' in cargo)
			assert(
				cargo.package &&
					typeof cargo.package === 'object' &&
					'publish' in cargo.package &&
					cargo.package.publish === false,
				`${path} needs publish = false`,
			);
	}
}

export async function verify(path: string, expected?: string) {
	const manifest = await $`tar -xOzf ${path} package/package.json`.json();
	const files = new Set(
		(await $`tar -tzf ${path}`.text()).trimEnd().split('\n'),
	);
	const name = packages.find((n) => manifest.name === `@epicenter/${n}`);
	assert(name && !manifest.private, `Unexpected public package in ${path}`);
	assert.match(
		manifest.version,
		/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-alpha\.[1-9]\d*)?$/,
	);
	if (expected) {
		assert.equal(name, expected, 'Packed the wrong package');
		const changes = await $`tar -xOzf ${path} package/CHANGELOG.md`.text();
		assert.equal(
			changes.match(/^## (\S+)/m)?.[1],
			manifest.version,
			'Update the newest changelog entry with the version',
		);
	}
	// Workspace resolution can hide incompatible pins until a consumer installs Bun.
	if (name === 'bun' || name === 'browser') {
		assert(
			!manifest.dependencies?.['@epicenter/browser'],
			'Runtime adapters must not depend on Browser',
		);
		for (const [dependency, version] of Object.entries(bunDependencies)) {
			assert.equal(
				manifest.dependencies?.[dependency],
				version,
				`Pin the exact ${dependency} version used to build ${name}`,
			);
		}
	}
	for (const file of files)
		assert(!/\.(test|spec)\./.test(file), `Test output in ${file}`);
	for (const field of [
		'dependencies',
		'peerDependencies',
		'optionalDependencies',
	]) {
		for (const [name, version] of Object.entries(manifest[field] ?? {})) {
			if (/^(workspace|catalog|file|link):/.test(String(version))) {
				throw new Error(
					`${path} still references local dependency ${name}@${String(version)}`,
				);
			}
		}
	}
	function checkTargets(value: unknown) {
		if (typeof value === 'string') {
			if (!files.has(`package/${value.replace(/^\.\//, '')}`))
				throw new Error(`${path} is missing ${value}`);
		} else if (value && typeof value === 'object') {
			for (const target of Object.values(value)) checkTargets(target);
		}
	}
	if (
		!manifest.exports?.['.'] ||
		(manifest.name === '@epicenter/core' && !manifest.bin?.epicenter)
	)
		throw new Error(`${path} lost its entry point`);
	checkTargets(manifest.exports);
	checkTargets(manifest.bin);
	console.log(
		`${manifest.name}@${manifest.version} sha256 ${new Bun.CryptoHasher('sha256').update(await Bun.file(path).arrayBuffer()).digest('hex')}`,
	);
	return { name: manifest.name as string, version: manifest.version as string };
}

async function check(paths: string[]) {
	if (paths.length) {
		for (const path of paths) await verify(path);
		return;
	}
	await checkVisibility();
	// The merge check has already built all packages.
	const dir = await mkdtemp(join(tmpdir(), 'epicenter-pack-'));
	try {
		for (const name of packages) {
			const path = join(dir, `${name}.tgz`);
			await $`bun pm pack --ignore-scripts --quiet --filename ${path}`.cwd(
				`packages/${name}`,
			);
			await verify(path, name);
		}
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

if (import.meta.main) await check(process.argv.slice(2));
