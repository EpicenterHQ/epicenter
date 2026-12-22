#!/usr/bin/env bun
/** Promote a published, stable release by preparing a reviewable website change. */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { verifySignature } from './signatures';
import { installers, macUpdate, repo, tag, version } from './version';

async function read(url: string) {
	const response = await fetch(url);
	assert.equal(response.status, 200, url);
	return response;
}

const release = await (
	await read(`https://api.github.com/repos/${repo}/releases/tags/${tag}`)
).json();
assert.equal(release.tag_name, tag);
assert.equal(release.draft, false);
assert.equal(release.prerelease, false);

const work = await mkdtemp(join(tmpdir(), 'whispering-feed-'));
try {
	const platforms: Record<string, { url: string; signature: string }> = {};
	for (const [target, name] of Object.entries({
		'darwin-aarch64': macUpdate,
		'linux-x86_64': installers.linux,
		'windows-x86_64': installers.win32,
	})) {
		const url = `https://github.com/${repo}/releases/download/${tag}/${name}`;
		for (const suffix of ['', '.sig']) {
			await Bun.write(join(work, name + suffix), await read(url + suffix));
		}
		platforms[target] = { url, signature: await verifySignature(work, name) };
	}
	await Bun.write(
		new URL('../../landing/public/whispering/latest.json', import.meta.url),
		JSON.stringify({ version, platforms }, null, '\t') + '\n',
	);
} finally {
	await rm(work, { recursive: true, force: true });
}
