import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { $ } from 'bun';

/** Check the installer itself. A successful link can still leave the
 * dynamically loaded CPU or Vulkan backend out of the package. */
export async function verifyRuntime(
	file: string,
	bundle: 'deb' | 'nsis',
	staging: string,
) {
	const linux = bundle === 'deb';
	const staged = await readdir(staging);
	for (const library of [
		'transcribe',
		'ggml',
		'ggml-base',
		'ggml-cpu-x64',
		'ggml-vulkan',
	]) {
		const name = linux ? `lib${library}.so` : `${library}.dll`;
		assert(staged.includes(name), `Missing staged library: ${name}`);
	}
	const dir = await mkdtemp(join(tmpdir(), 'whispering-runtime-'));
	try {
		if (linux) await $`dpkg-deb -x ${file} ${dir}`;
		else await $`7z x -y ${file} ${`-o${dir}`}`.quiet();
		const installed = linux ? join(dir, 'usr/lib') : dir;
		for (const name of staged) {
			const source = await readFile(join(staging, name));
			const copy = await readFile(join(installed, name));
			assert(source.equals(copy), `Changed in installer: ${name}`);
		}
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}
