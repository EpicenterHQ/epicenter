import { expect, test } from 'bun:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(
	new URL('./check-catalog-pins.ts', import.meta.url),
);

// Exercise the actual command and its repository-root lookup without changing
// the real catalog or lockfile.
test.each([
	['1.2.3', true],
	['^1.2.3', true],
	['~1.2.3', true],
	['0.0.0', true],
	['^1.2.3-preview.1+build.42', true],
	['1.2.3-0', true],
	['latest', false],
	['preview', false],
	['workspace:*', false],
	['>=1.0.0', false],
	['*', false],
	['1.2.x', false],
	['1.2', false],
	['01.2.3', false],
	['1.2.3-01', false],
	['1.2.3 || 2.0.0', false],
	['', false],
])('catalog spec %j follows the pin policy', (spec, pinned) => {
	const dir = mkdtempSync(join(tmpdir(), 'catalog-pins-'));
	try {
		execFileSync('git', ['init', '-q'], { cwd: dir });
		writeFileSync(
			join(dir, 'package.json'),
			JSON.stringify({ workspaces: { catalog: { example: spec } } }),
		);
		const result = spawnSync(process.execPath, [script], {
			cwd: dir,
			encoding: 'utf8',
		});
		expect(result.status).toBe(pinned ? 0 : 1);
		if (pinned) {
			expect(result.stdout).toContain('1 catalog entries scanned, all pinned');
		} else {
			expect(result.stderr).toContain(
				`workspaces.catalog: "example": "${spec}"`,
			);
			expect(result.stderr).toContain('exact, caret or tilde semver version');
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
