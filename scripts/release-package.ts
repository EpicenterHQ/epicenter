#!/usr/bin/env bun
/** Pack locally. Only an explicit publication of a home-tested main build can write remotely. */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';

import { $ } from 'bun';

import { version as browserVersion } from '../packages/browser/package.json';
import { packages, verify } from './check-pack';

const upstream = 'https://github.com/EpicenterHQ/epicenter.git';
const registry = 'https://registry.npmjs.org';

type HomeManifest = {
	dependencies?: Record<string, string>;
	devDependencies?: Record<string, string>;
	optionalDependencies?: Record<string, string>;
};

const isWithin = (outer: string, inner: string) =>
	inner === outer ||
	inner.startsWith(outer.endsWith(sep) ? outer : outer + sep);

async function pack(folder: string, dir: string) {
	const name = basename(folder);
	const { version } = await Bun.file(join(folder, 'package.json')).json();
	assert.match(version, /^0\.\d+\.\d+$/);
	await rm(join(folder, 'dist'), { recursive: true, force: true });
	const path = join(dir, `epicenter-${name}-${version}.tgz`);
	await $`bun pm pack --quiet --filename ${path}`.cwd(folder);
	return { path, ...(await verify(path, name)) };
}

export async function testedArchive(home: string, name: string, path: string) {
	const homeReal = await realpath(home);
	const pkg = (await Bun.file(
		join(home, 'package.json'),
	).json()) as HomeManifest;
	for (const field of ['devDependencies', 'optionalDependencies'] as const) {
		assert(
			pkg[field]?.[name] === undefined,
			`${home}/package.json declares ${name} in ${field}. Keep it only in dependencies.`,
		);
	}
	const pin = pkg.dependencies?.[name];
	assert(
		typeof pin === 'string' && /^\.\/vendor\/[^/\\]+\.tgz$/.test(pin),
		`Expected ${name} pinned to ./vendor/<file>.tgz in the home`,
	);
	const archiveReal = await realpath(join(home, pin));
	assert(
		isWithin(homeReal, archiveReal),
		`${pin} resolves outside ${homeReal}`,
	);
	const tested = await readFile(archiveReal);
	assert(
		tested.equals(await readFile(path)),
		`The home's ${name} archive differs from this commit. Install and try the new candidate first.`,
	);
	const integrity =
		'sha512-' + new Bun.CryptoHasher('sha512').update(tested).digest('base64');

	// Verify the archive is actually installed in bun.lock and node_modules.
	const lockPath = join(home, 'bun.lock');
	assert(
		existsSync(lockPath),
		`Expected bun.lock in ${home}. Install and try the new candidate first.`,
	);
	const lock = Bun.JSONC.parse(await readFile(lockPath, 'utf8')) as {
		workspaces?: Record<string, { dependencies?: Record<string, string> }>;
		packages?: Record<string, unknown[]>;
	};
	assert.equal(
		lock.workspaces?.['']?.dependencies?.[name],
		pin,
		`${home}/bun.lock root dependencies do not match ${name}@${pin}.`,
	);
	const locked = lock.packages?.[name];
	assert(
		Array.isArray(locked) && locked[0] === `${name}@${pin}`,
		`${home}/bun.lock does not have ${name}@${pin} installed.`,
	);
	assert.equal(
		locked[2],
		integrity,
		`${home}/bun.lock integrity for ${name} differs from ${pin}.`,
	);
	const installedDir = join(home, 'node_modules', name);
	assert(
		existsSync(installedDir),
		`${name} is not installed in ${home}/node_modules.`,
	);
	const installedReal = await realpath(installedDir);
	assert(
		isWithin(homeReal, installedReal),
		`${name} in ${home}/node_modules resolves outside ${homeReal}`,
	);
	for (const [entry, file] of await new Bun.Archive(tested).files()) {
		const rel = entry.replace(/^package\//, '');
		const target = join(installedReal, rel);
		assert(
			existsSync(target),
			`Installed ${name} is missing ${rel}. Reinstall ${pin} first.`,
		);
		const targetReal = await realpath(target);
		assert(
			isWithin(installedReal, targetReal),
			`Installed ${name}/${rel} resolves outside ${installedReal}`,
		);
		const actual = await readFile(targetReal);
		assert(
			actual.equals(Buffer.from(await file.arrayBuffer())),
			`Installed ${name}/${rel} differs from ${pin}. Reinstall and try it first.`,
		);
	}
	return integrity;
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

// npm can accept the upload before its metadata becomes visible. Retry only
// the read. A visible version with unexpected bytes is a hard failure.
export async function confirmIntegrity(
	tag: string,
	expected: string,
	read: () => Promise<string | undefined>,
	wait: () => Promise<unknown> = () => Bun.sleep(5000),
) {
	for (let attempt = 0; attempt <= 36; attempt++) {
		const actual = await read();
		if (actual !== undefined) {
			assert.equal(
				actual,
				expected,
				`Integrity mismatch for ${tag} on npm. No tag created.`,
			);
			return;
		}
		if (attempt === 36) break;
		if (attempt === 0) console.log(`Waiting for npm to list ${tag}…`);
		await wait();
	}
	throw new Error(
		`npm has not listed ${tag} yet. No tag created. Check the registry before retrying.`,
	);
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
		'Run release from a public package directory',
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
			if (name === 'bun')
				assert(
					(await published('@epicenter/browser')).versions[browserVersion],
					`Publish @epicenter/browser@${browserVersion} before Bun`,
				);
			assert(
				Bun.semver.order(pkg.version, npm['dist-tags'].latest) > 0,
				'Choose a version newer than latest',
			);
			await $`bun publish ${pkg.path} --tag ${name === 'browser' ? 'next' : 'latest'} --access public --registry ${registry}`.cwd(
				dir,
			);
		}
		// If npm succeeded but tagging failed, retry without publishing again.
		await confirmIntegrity(
			tag,
			integrity,
			async () =>
				(await published(pkg.name)).versions[pkg.version]?.dist.integrity,
		);
		await $`git push ${upstream} ${sha}:${ref}`;
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

if (import.meta.main) await release();
