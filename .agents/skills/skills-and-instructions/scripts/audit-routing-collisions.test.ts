/**
 * Routing collision tests for the cases that read no skill's wording: a usage
 * error, `--help`, and a phrase nobody mentions. `skill-catalog.test.ts`
 * covers claiming and disclaiming with injected descriptions.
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
