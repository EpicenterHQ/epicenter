import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { $ } from 'bun';

import { verifySignature } from './signatures';
import { assets, installers, version } from './version';

test('the release accepts one complete build and rejects mixed or modified installers', async () => {
	const dir = await mkdtemp(join(import.meta.dir, 'candidate-'));
	const verify = () =>
		$`bun ${join(import.meta.dir, 'release.ts')}`.cwd(dir).quiet().nothrow();
	try {
		const commit = (await $`git rev-parse HEAD`.text()).trim();
		await mkdir(join(dir, 'installers'));
		for (const name of assets) {
			const path = join(dir, 'installers', name);
			await Bun.write(path, name);
			const sha256 = new Bun.CryptoHasher('sha256').update(name).digest('hex');
			await Bun.write(`${path}.json`, JSON.stringify({ commit, sha256 }));
		}
		const valid = await verify();
		expect(valid.exitCode).toBe(0);
		expect(valid.stdout.toString()).toContain(
			`whispering-v${version} at ${commit}`,
		);
		const file = join(dir, 'installers', installers.darwin);
		await Bun.write(file, 'changed');
		expect((await verify()).stderr.toString()).toContain(
			'Changed after packaging',
		);
		await Bun.write(`${file}.json`, JSON.stringify({ commit: 'other' }));
		expect((await verify()).stderr.toString()).toContain('Wrong source');
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test.skipIf(!Bun.which('minisign'))(
	'a Tauri signature binds the key, installer bytes, name and version',
	async () => {
		const dir = await mkdtemp(join(tmpdir(), 'whispering-test-'));
		const key = join(dir, 'key');
		const name = installers.linux;
		const path = join(dir, name);
		try {
			await $`bunx --no-install tauri signer generate --ci -p test -w ${key}`.quiet();
			const pub = await Bun.file(`${key}.pub`).text();
			const sign = (v: string) =>
				$`bunx --no-install tauri signer sign -f ${key} -p test --app-version ${v} ${path}`.quiet();
			await Bun.write(path, name);
			await sign(version);
			expect(await verifySignature(dir, name, pub)).toBe(
				(await Bun.file(`${path}.sig`).text()).trim(),
			);
			await expect(verifySignature(dir, name)).rejects.toThrow();
			await Bun.write(join(dir, 'renamed'), name);
			await Bun.write(join(dir, 'renamed.sig'), Bun.file(`${path}.sig`));
			await expect(verifySignature(dir, 'renamed', pub)).rejects.toThrow();
			await Bun.write(path, 'changed');
			await expect(verifySignature(dir, name, pub)).rejects.toThrow();
			await sign('0.0.1');
			await expect(verifySignature(dir, name, pub)).rejects.toThrow();
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	},
);
