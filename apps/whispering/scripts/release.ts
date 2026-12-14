#!/usr/bin/env bun
/** Check one commit's installer set. Only --draft writes to GitHub. */
import assert from 'node:assert/strict';
import { $ } from 'bun';
import { installers, version } from './version';

const draft = process.argv[2] === '--draft';
assert(
	process.argv.length === (draft ? 3 : 2),
	'Expected release or release --draft',
);
const tag = `whispering-v${version}`;
const sha = (await $`git rev-parse HEAD`.text()).trim();
const files = Object.values(installers);
const lines: string[] = [];
for (const name of files) {
	const path = `installers/${name}`;
	const receipt = await Bun.file(`${path}.json`).json();
	assert.equal(receipt.commit, sha, `Wrong source for ${name}`);
	const hash = new Bun.CryptoHasher('sha256')
		.update(await Bun.file(path).arrayBuffer())
		.digest('hex');
	assert.equal(receipt.sha256, hash, `Changed after packaging: ${name}`);
	if (draft) {
		assert(
			receipt.signedBuild && Bun.file(`${path}.sig`).size > 0,
			`Unsigned: ${name}`,
		);
	}
	lines.push(`${hash}  ${name}\n`);
}
await Bun.write('installers/SHA256SUMS', lines.join(''));
console.log(`${tag} at ${sha}\n${lines.join('')}`);

if (draft) {
	assert.equal(
		(await $`git status --porcelain --untracked-files=no`.text()).trim(),
		'',
		'Use a clean checkout',
	);
	const repo = 'EpicenterHQ/epicenter';
	const comparison = await $`gh api repos/${repo}/compare/${sha}...main`.json();
	assert.equal(
		comparison.merge_base_commit.sha,
		sha,
		'The commit must be on main',
	);
	const refs =
		await $`gh api repos/${repo}/git/matching-refs/tags/${tag}`.json();
	assert(
		!refs.some((r: { ref: string }) => r.ref === `refs/tags/${tag}`),
		`${tag} already exists`,
	);
	const title = `Whispering v${version}`;
	const notes = `Manual install. Built from ${sha}.`;
	const assets = files.flatMap((name) => [name, `${name}.sig`]);
	await $`gh release create ${tag} --repo ${repo} --target ${sha} --draft --latest=false --title ${title} --notes ${notes} SHA256SUMS ${assets}`.cwd(
		'installers',
	);
}
