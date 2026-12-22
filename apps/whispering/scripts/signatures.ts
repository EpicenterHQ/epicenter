import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { $ } from 'bun';

import config from '../src-tauri/tauri.conf.json';
import { version } from './version';

// Tauri wraps both Minisign files in base64. -Q prints only the authenticated
// comment, which binds the bytes to the filename and the announced version.
export async function verifySignature(
	dir: string,
	name: string,
	key = config.plugins.updater.pubkey,
) {
	const path = join(dir, name);
	const signature = (await Bun.file(`${path}.sig`).text()).trim();
	const work = await mkdtemp(join(tmpdir(), 'whispering-signature-'));
	try {
		const pub = join(work, 'key.pub');
		const sig = join(work, 'signature');
		await Bun.write(pub, Buffer.from(key, 'base64'));
		await Bun.write(sig, Buffer.from(signature, 'base64'));
		const comment = await $`minisign -Q -Vm ${path} -p ${pub} -x ${sig}`.text();
		const [timestamp, file, release, ...extra] = comment.trimEnd().split('\t');
		assert.match(timestamp ?? '', /^timestamp:\d+$/);
		assert.equal(file, `file:${name}`);
		assert.equal(release, `version:${version}`);
		assert.equal(extra.length, 0);
		return signature;
	} finally {
		await rm(work, { recursive: true, force: true });
	}
}
