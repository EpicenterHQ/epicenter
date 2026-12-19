/**
 * Routing collision contract tests.
 *
 * `references/composition-audit.md` documents this script's exit codes and its
 * `phrase -> skill/SKILL.md` line format, so both are contract rather than
 * implementation. These tests exist so the shared-catalog extraction and the
 * `--explain` flag cannot drift them.
 *
 * The single-owner tests deliberately check current descriptions. A change
 * to the owner of "asymmetric wins" or "simplification" should trigger review.
 * The lexical pass tests cover multiple claimants with injected descriptions.
 */

import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(
	new URL('./audit-routing-collisions.ts', import.meta.url),
);

function run(...args: string[]): {
	code: number | null;
	out: string;
	err: string;
} {
	const result = spawnSync('bun', [scriptPath, ...args], { encoding: 'utf8' });
	return { code: result.status, out: result.stdout, err: result.stderr };
}

test('no phrase is a usage error', () => {
	const { code, err } = run();

	expect(code).toBe(2);
	expect(err).toContain('Usage:');
});

test('--help prints usage and succeeds', () => {
	const { code, out } = run('--help');

	expect(code).toBe(0);
	expect(out).toContain('--explain');
});

test('a phrase no description mentions exits 1 with no owner', () => {
	const { code, out, err } = run('zzz-no-skill-claims-this');

	expect(code).toBe(1);
	expect(out).toBe('');
	expect(err).toContain('No skill description claims');
});

test('a single owner exits 0 in the documented line format', () => {
	const { code, out } = run('asymmetric wins');

	expect(code).toBe(0);
	expect(out).toBe('asymmetric wins -> rethink/SKILL.md\n');
});

test('--explain annotates without changing the line prefix or exit code', () => {
	const plain = run('asymmetric wins');
	const explained = run('--explain', 'asymmetric wins');

	expect(explained.code).toBe(plain.code);
	expect(explained.out).toBe('asymmetric wins -> rethink/SKILL.md [claims]\n');
});

test('a single claimant with no collision exits 0', () => {
	const { code, out } = run('--explain', 'simplification');

	expect(code).toBe(0);
	expect(out).toContain('code-collapse/SKILL.md [claims]');
});

test('a phrase every mention routes away is reported as unowned', () => {
	// ui-design explicitly excludes a one-line fix. No other skill claims it.
	const { code, out, err } = run('--explain', 'one-line CSS fix');

	expect(code).toBe(1);
	expect(out).toContain('ui-design/SKILL.md [disclaims]');
	expect(err).toContain('No skill description claims');
	expect(err).toContain('route it elsewhere');
});

test('an always-on claimant is reported without changing stdout or the exit code', () => {
	// Both AGENTS.md and post-implementation-review mention substantial
	// changes. The always-on claim belongs on stderr so stdout still names
	// exactly one skill.
	const { code, out, err } = run('substantial');

	expect(code).toBe(0);
	expect(out).toBe('substantial -> post-implementation-review/SKILL.md\n');
	expect(err).toContain('AGENTS.md');
	expect(err).toContain('loads before any description');
});

test('a phrase no always-on file mentions reports no always-on claimant', () => {
	const { err } = run('asymmetric wins');

	expect(err).not.toContain('AGENTS.md');
});
