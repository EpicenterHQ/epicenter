#!/usr/bin/env bun
/**
 * The local merge gate, and the one step CI's `quality` job runs. To add or
 * remove a check, edit the phases below.
 *
 * One check is not here: `bun run test:rust`, the Rust tests of Whispering
 * and its plugins. It needs a Rust toolchain and minutes of compiling in a
 * fresh checkout, so CI runs it as its own job when native inputs change and you
 * run it by name after changing Rust.
 */

type Check = { name: string; cmd: string[] };

async function runCheck({ name, cmd }: Check) {
	const start = performance.now();
	const proc = Bun.spawn(cmd, { stdout: 'pipe', stderr: 'pipe' });
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	const ms = Math.round(performance.now() - start);
	return { name, exitCode, ms, stdout, stderr };
}

async function runPhase(checks: Check[]) {
	const results = await Promise.all(checks.map(runCheck));
	for (const r of results) {
		const mark = r.exitCode === 0 ? '✓' : '✗';
		console.log(`${mark} ${r.name} (${r.ms}ms)`);
	}
	const failed = results.filter((r) => r.exitCode !== 0);
	if (failed.length === 0) return;
	for (const r of failed) {
		console.error(`\n--- ${r.name} (exit ${r.exitCode}) ---`);
		if (r.stdout) process.stderr.write(r.stdout);
		if (r.stderr) process.stderr.write(r.stderr);
	}
	process.exit(1);
}

const totalStart = performance.now();

// Fast static checks fail immediately before builds and tests.
// Errors fail the gate; warnings do not. Bun annotates GitHub Actions diffs automatically.
await runPhase([
	{ name: 'fmt', cmd: ['bun', 'fmt', '--no-script', '--check'] },
	{ name: 'lint', cmd: ['bun', 'lint', '--no-script', '--quiet'] },
	{ name: 'check:doc-paths', cmd: ['bun', 'run', 'check:doc-paths'] },
	{ name: 'check:catalog-pins', cmd: ['bun', 'run', 'check:catalog-pins'] },
	{ name: 'check:boot-purity', cmd: ['bun', 'run', 'check:boot-purity'] },
]);

// Consumers resolve published packages through their built exports.
await runPhase([
	{
		name: 'build packages',
		cmd: ['bun', 'run', '--filter', './packages/*', 'build'],
	},
]);

// Post-build checks are independent and run in parallel.
// GitHub checks the website in its own required job so it can ship that build.
const postBuild: Check[] = [
	{ name: 'check:pack', cmd: ['bun', 'run', 'check:pack'] },
	// A workspace build with skipLibCheck can hide broken consumer types.
	{
		name: 'Bun public declarations',
		cmd: [
			'bun',
			'x',
			'tsc',
			'--ignoreConfig',
			'--noEmit',
			'--strict',
			'--target',
			'esnext',
			'--module',
			'nodenext',
			'--types',
			'bun',
			'packages/bun/dist/bun/src/index.d.ts',
			'packages/bun/dist/bun/src/internal.d.ts',
		],
	},
	...(process.argv.includes('--without-site-build')
		? []
		: [
				{
					name: 'landing check:build',
					cmd: ['bun', 'run', '--cwd', 'apps/landing', 'check:build'],
				},
			]),
	{ name: 'typecheck', cmd: ['bun', 'run', 'typecheck'] },
	{ name: 'test', cmd: ['bun', 'run', 'test'] },
	// Unused files, exports and dependencies, per knip.jsonc.
	{ name: 'knip', cmd: ['bun', 'x', 'knip', '--no-progress'] },
];

await runPhase(postBuild);

const totalSeconds = ((performance.now() - totalStart) / 1000).toFixed(1);
console.log(`\nAll checks passed in ${totalSeconds}s.`);
