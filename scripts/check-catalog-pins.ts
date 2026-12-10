#!/usr/bin/env bun
/** Check workspaces.catalog for exact, caret or tilde semver pins. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], {
	encoding: 'utf8',
}).trim();
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
	workspaces: { catalog: Record<string, string> };
};

const pinnedVersion =
	/^[~^]?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*)?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/;
const entries = Object.entries(pkg.workspaces.catalog);
const violations = entries.filter(([, spec]) => !pinnedVersion.test(spec));

if (violations.length === 0) {
	console.log(
		`check:catalog-pins: ${entries.length} catalog entries scanned, all pinned.`,
	);
	process.exit(0);
}

console.error(
	`check:catalog-pins: ${violations.length} invalid catalog spec(s):\n`,
);
for (const [dep, spec] of violations) {
	console.error(`  workspaces.catalog: "${dep}": "${spec}"`);
}
console.error(
	'\nPin each to an exact, caret or tilde semver version (e.g. "1.2.3", "^1.2.3", "~1.2.3").',
);
process.exit(1);
