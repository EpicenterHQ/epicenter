import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const controls = readFileSync(
	new URL('./controls.css', import.meta.url),
	'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');
const classes = new Set(
	Array.from(controls.matchAll(/\.([a-z][\w-]*)/g), (m) => m[1]),
);

function overrides(source: string) {
	const hits: string[] = [];
	for (const [variant] of source.matchAll(/\[[^\s\]]*&[^\s\]]*\]:/g)) {
		// Tailwind writes descendant spaces as underscores, as in .list-label_h3.
		for (const [, name] of variant.matchAll(/\.([a-z][a-z0-9-]*)/g)) {
			if (classes.has(name)) hits.push(variant);
		}
	}
	return hits;
}

test('recognize selectors targeting kit internals, including descendants', () => {
	expect(
		overrides(
			'[&_.row]:rounded-none [&_.list-label_h3]:text-sm [&_.row-custom]:p-0',
		),
	).toEqual(['[&_.row]:', '[&_.list-label_h3]:']);
});

function* sources(root: string): Generator<string> {
	for (const entry of readdirSync(root, { withFileTypes: true })) {
		const path = root + '/' + entry.name;
		if (entry.isDirectory()) {
			if (
				!['node_modules', 'dist', 'build', 'target', '.svelte-kit'].includes(
					entry.name,
				)
			)
				yield* sources(path);
		} else if (
			entry.isFile() &&
			/\.(svelte|[cm]?[jt]sx?|css|html)$/.test(path)
		) {
			yield path;
		}
	}
}

test('apps choose kit options instead of restyling internal classes', () => {
	const root = fileURLToPath(new URL('../../../apps', import.meta.url));
	const hits: string[] = [];
	for (const path of sources(root)) {
		for (const selector of overrides(readFileSync(path, 'utf8'))) {
			hits.push(path + ' ' + selector);
		}
	}
	expect(hits).toEqual([]);
});
