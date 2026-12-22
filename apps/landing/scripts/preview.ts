#!/usr/bin/env bun
/** Upload an already built site and print its stable PR URL. */
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { $ } from 'bun';

const number = process.argv[2];
if (!number || !/^[1-9]\d*$/.test(number))
	throw new Error('Expected a PR number');
const alias = `pr-${number}`;
const dir = await mkdtemp(join(tmpdir(), 'landing-preview-'));
let url: string | undefined;
try {
	await $`WRANGLER_OUTPUT_FILE_DIRECTORY=${dir} bunx --bun --no-install wrangler versions upload --env preview --preview-alias ${alias} --tag ${alias}`.quiet();
	for (const file of await readdir(dir)) {
		for (const line of (await Bun.file(join(dir, file)).text())
			.trim()
			.split('\n')) {
			const result = JSON.parse(line);
			if (result.type === 'version-upload' && result.preview_alias_url) {
				url = new URL(result.preview_alias_url).href;
			}
		}
	}
	if (!url) throw new Error('No preview URL returned');
	console.log(url);
} finally {
	await rm(dir, { recursive: true, force: true });
}
