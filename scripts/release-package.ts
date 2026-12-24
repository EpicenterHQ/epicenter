#!/usr/bin/env bun
/** Pack locally. Only an explicit publication of a home-tested main build can write remotely. */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';

import { $ } from 'bun';

import { bunDependencies, packages, verify } from './check-pack';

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

const root = resolve(import.meta.dir, '..');
// The order matters. Bun installs the exact versions of both other SDKs.
const sdks = ['core', 'browser', 'bun'];

type Candidate = Awaited<ReturnType<typeof pack>> & { integrity: string };
type Registry = Awaited<ReturnType<typeof published>>;

// Decide the entire batch before the first write. A matching version never
// needs another upload, including when an earlier run stopped before git push.
export function publicationPlan(
	pkg: Candidate,
	npm: Registry,
	sha: string,
	taggedAt?: string,
) {
	const tag = `${pkg.name}@${pkg.version}`;
	const live = npm.versions[pkg.version];
	if (live) {
		assert.equal(
			live.dist.integrity,
			pkg.integrity,
			`Integrity mismatch for ${tag} on npm`,
		);
		if (!taggedAt) return 'tag';
		assert.equal(
			taggedAt,
			sha,
			`${tag} is tagged at another commit. Release changed packages individually.`,
		);
		return 'done';
	}
	assert(
		!taggedAt,
		`${tag} has a Git tag but npm does not list it. Check the registry before retrying.`,
	);
	assert(
		Bun.semver.order(pkg.version, npm['dist-tags'].latest) > 0,
		`${tag} must be newer than latest`,
	);
	return 'publish';
}

async function publishBatch(sha: string, batch: Candidate[]) {
	const candidates = batch.map((pkg) => {
		const tag = `${pkg.name}@${pkg.version}`;
		return { pkg, tag, ref: 'refs/tags/' + tag };
	});
	const refs = (
		await $`git ls-remote ${upstream} refs/heads/main ${candidates.map(({ ref }) => ref)}`.text()
	)
		.trimEnd()
		.split('\n');
	assert(
		refs.includes(`${sha}\trefs/heads/main`),
		'Publish from the current upstream main commit',
	);
	const plan = await Promise.all(
		candidates.map(async ({ pkg, tag, ref }) => {
			const taggedAt = refs
				.find((line) => line.endsWith('\t' + ref))
				?.split('\t')[0];
			const action = publicationPlan(
				pkg,
				await published(pkg.name),
				sha,
				taggedAt,
			);
			return { pkg, tag, ref, action };
		}),
	);

	// The single-package command must meet the same dependency requirements.
	if (batch.length === 1 && batch[0]?.name === '@epicenter/bun') {
		for (const [name, version] of Object.entries(bunDependencies)) {
			assert(
				(await published(name)).versions[version],
				`Publish ${name}@${version} before Bun`,
			);
		}
	}

	for (const { tag, action } of plan) console.log(`${tag}  ${action}`);
	for (const { pkg, tag, ref, action } of plan) {
		if (action === 'done') continue;
		if (action === 'publish') {
			await $`bun publish ${pkg.path} --tag latest --access public --registry ${registry}`.cwd(
				dirname(pkg.path),
			);
			await confirmIntegrity(
				tag,
				pkg.integrity,
				async () =>
					(await published(pkg.name)).versions[pkg.version]?.dist.integrity,
			);
		}
		await $`git push ${upstream} ${sha}:${ref}`;
		console.log(`${tag} verified and tagged`);
	}
}

export async function release() {
	const [mode, home, ...extra] = process.argv.slice(2);
	if (mode === '--help') {
		console.log(`For one package, run from its directory. From the root this releases Core, Browser and Bun together.

bun run release                   Build local archives
                                  Install them in a test home and exercise the app.
bun run release --publish <home>  Verify, publish to latest and tag from upstream main

Optional rehearsal: bun run release --check <home> runs the same local verification without publishing.
After an interruption, wait for npm to list accepted uploads and rerun from the same commit.`);
		return;
	}
	assert(
		mode === undefined ||
			((mode === '--check' || mode === '--publish') && home && !extra.length),
		'Expected release, release --check <home> or release --publish <home>',
	);
	const folder = process.cwd();
	const name = basename(folder);
	assert(
		folder === root ||
			(packages.includes(name) && folder === join(root, 'packages', name)),
		'Run release from the repository root or a public package directory',
	);
	const names = folder === root ? sdks : [name];
	const dir = await mkdtemp(join(tmpdir(), 'epicenter-release-'));
	if (mode === undefined) {
		for (const member of names)
			console.log((await pack(join(root, 'packages', member), dir)).path);
		return;
	}
	try {
		assert(home);
		const sha = (await $`git rev-parse HEAD`.text()).trim();
		assert(
			!(await $`git status --porcelain --untracked-files=no`.text()).trim(),
			'Use a clean checkout',
		);
		await $`git archive ${sha} | tar -x -C ${dir}`.cwd(root);
		await $`bun install --frozen-lockfile --ignore-scripts`.cwd(dir);
		const batch: Candidate[] = [];
		for (const member of names) {
			const pkg = await pack(join(dir, 'packages', member), dir);
			const integrity = await testedArchive(home, pkg.name, pkg.path);
			console.log(`${pkg.name}@${pkg.version} at ${sha} matches the home`);
			batch.push({ ...pkg, integrity });
		}
		if (mode === '--publish') await publishBatch(sha, batch);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

if (import.meta.main) await release();
