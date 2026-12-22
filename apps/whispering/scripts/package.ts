#!/usr/bin/env bun
/** Build one native installer. An unsigned rehearsal needs no credentials. */
import assert from 'node:assert/strict';
import { copyFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { $ } from 'bun';

import { verifyRuntime } from './runtime';
import { installers, macUpdate, version } from './version';

const signed = process.argv[2] === '--signed';
assert(
	process.argv.length === (signed ? 3 : 2),
	'Expected package or package --signed',
);
const commit = (await $`git rev-parse HEAD`.text()).trim();
const platform = process.platform;
assert(platform === 'darwin' || platform === 'linux' || platform === 'win32');
const mac = platform === 'darwin';
assert(
	mac ? process.arch === 'arm64' : process.arch === 'x64',
	'Build on Apple silicon, Linux x64 or Windows x64',
);
const bundle = mac ? 'dmg' : platform === 'linux' ? 'deb' : 'nsis';
const target = resolve(
	process.env.CARGO_TARGET_DIR ?? '../../target',
	'release/bundle',
);
const output = resolve('installers');
const flags = signed ? [] : ['--no-sign'];

if (signed)
	assert.equal(
		(await $`git status --porcelain --untracked-files=no`.text()).trim(),
		'',
		'Use a clean checkout',
	);
if (mac && signed) {
	for (const key of [
		'APPLE_SIGNING_IDENTITY',
		'APPLE_ID',
		'APPLE_TEAM_ID',
		'APPLE_PASSWORD',
		'APPLE_CERTIFICATE',
		'APPLE_CERTIFICATE_PASSWORD',
	])
		assert(process.env[key], `Missing ${key}`);
}

await $`bun run --filter './packages/*' build`.cwd('../..');
if (mac) {
	// Request both. With only dmg Tauri cleans the app before we can verify it.
	await $`CI=true bunx --bun --no-install tauri build --ci ${flags} --bundles app,dmg`;
	const app = join(target, 'macos/Whispering.app');
	assert.equal(
		(
			await $`plutil -extract CFBundleShortVersionString raw ${app}/Contents/Info.plist`.text()
		).trim(),
		version,
	);
	if (signed) {
		await $`codesign --verify --deep --strict ${app}`;
		await $`xcrun stapler validate ${app}`;
	}
} else {
	if (platform === 'win32') {
		await $`bunx --bun --no-install tauri icon src-tauri/icons/icon.png --output src-tauri/gen/icons`;
		await copyFile('src-tauri/gen/icons/icon.ico', 'src-tauri/icons/icon.ico');
	}
	await $`CI=true bunx --bun --no-install tauri build --ci ${flags} --bundles ${bundle}`;
}

const name = installers[platform];
const file = join(target, bundle, name);
if (bundle !== 'dmg')
	await verifyRuntime(file, bundle, 'src-tauri/transcribe-libs');
if (mac && signed) {
	const { APPLE_ID, APPLE_TEAM_ID, APPLE_PASSWORD } = process.env;
	await $`xcrun notarytool submit ${file} --apple-id ${APPLE_ID} --password ${APPLE_PASSWORD} --team-id ${APPLE_TEAM_ID} --wait`;
	await $`xcrun stapler staple ${file}`;
	await $`xcrun stapler validate ${file}`;
}
await mkdir(output, { recursive: true });
await copyFile(file, join(output, name));
const names = [name];
if (mac) {
	await $`COPYFILE_DISABLE=1 tar -czf ${join(output, macUpdate)} -C ${join(target, 'macos')} Whispering.app`;
	names.push(macUpdate);
}
for (const asset of names) {
	const path = join(output, asset);
	const sha256 = new Bun.CryptoHasher('sha256')
		.update(await Bun.file(path).arrayBuffer())
		.digest('hex');
	await Bun.write(
		`${path}.json`,
		JSON.stringify({ commit, sha256, signedBuild: signed }),
	);
	console.log(`Prepared ${asset}`);
}
