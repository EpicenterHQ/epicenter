#!/usr/bin/env bun
/** Verify the files consumers resolve in a packed release, before publishing. */
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { $ } from 'bun';

async function verify(path: string) {
	const manifest = await $`tar -xOzf ${path} package/package.json`.json();
	const files = new Set((await $`tar -tzf ${path}`.text()).split('\n'));
	for (const field of [
		'dependencies',
		'peerDependencies',
		'optionalDependencies',
	]) {
		for (const [name, version] of Object.entries(manifest[field] ?? {})) {
			if (/^(workspace|catalog|file|link):/.test(String(version))) {
				throw new Error(
					`${path} still references local dependency ${name}@${version}`,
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
}

if (process.argv[2] === '--candidate') {
	// Give every candidate its own path so a rebuild cannot replace tested bytes.
	const dir = await mkdtemp(join(tmpdir(), 'epicenter-release-'));
	await $`bun pm pack --quiet --destination ${dir}`;
	const [file] = await readdir(dir);
	if (!file) throw new Error('Packing produced no archive');
	const path = join(dir, file);
	await verify(path);
	console.log(path);
} else if (process.argv.length > 2) {
	for (const path of process.argv.slice(2)) await verify(path);
} else {
	// The merge check has already built both packages.
	const dir = await mkdtemp(join(tmpdir(), 'epicenter-pack-'));
	try {
		for (const name of ['core', 'ui']) {
			const path = join(dir, `${name}.tgz`);
			await $`bun pm pack --ignore-scripts --quiet --filename ${path}`.cwd(
				`packages/${name}`,
			);
			await verify(path);
		}
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}
