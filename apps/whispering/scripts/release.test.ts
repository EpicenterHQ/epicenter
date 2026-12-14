import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { $ } from 'bun';
import { installers, version } from './version';

test('the release accepts one complete build and rejects mixed or modified installers', async () => {
	const dir = await mkdtemp(join(import.meta.dir, 'candidate-'));
	const verify = () =>
		$`bun ${join(import.meta.dir, 'release.ts')}`.cwd(dir).quiet().nothrow();
	try {
		const commit = (await $`git rev-parse HEAD`.text()).trim();
		await mkdir(join(dir, 'installers'));
		for (const name of Object.values(installers)) {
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
