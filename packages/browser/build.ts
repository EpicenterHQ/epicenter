import { rm } from 'node:fs/promises';

import { $ } from 'bun';
import { build } from 'vite';

// A removed entry point or renamed chunk must disappear from the next pack.
await rm(new URL('./dist/', import.meta.url), { recursive: true, force: true });
await $`tsc -p tsconfig.json`;

// The URL import stands alone. Installed callers share the same engine
// even when a page imports both the browser client and the host adapter.
const installed = await Bun.build({
	entrypoints: ['src/index.ts', 'src/adapter.ts', 'src/cloud.ts'],
	target: 'browser',
	minify: true,
	splitting: true,
	external: ['@epicenter/core', '@y/y', 'lib0', 'typebox', 'wellcrafted'],
	outdir: 'dist',
});
if (!installed.success) throw new AggregateError(installed.logs);
const standalone = await Bun.build({
	entrypoints: ['src/standalone.ts'],
	target: 'browser',
	minify: true,
});
if (!standalone.success || standalone.outputs.length !== 1)
	throw new AggregateError(standalone.logs);
await Bun.write('dist/epicenter.js', standalone.outputs[0]!);

// Keep SQLite and WASM entirely out of the page entry point.
const { output } = await build({
	configFile: false,
	publicDir: false,
	logLevel: 'error',
	build: {
		write: false,
		assetsInlineLimit: Number.MAX_SAFE_INTEGER,
		rolldownOptions: {
			input: 'src/worker.ts',
			preserveEntrySignatures: 'strict',
			output: { format: 'es' },
		},
	},
});
if (output.length !== 1 || output[0].type !== 'chunk')
	throw Error('Expected a standalone SQLite worker module');
await Bun.write('dist/worker.js', output[0].code);
const notices = [await Bun.file('LICENSE').text()];
for (const name of [
	'@y/y',
	'lib0',
	'oauth4webapi',
	'typebox',
	'wellcrafted',
	'@sqlite.org/sqlite-wasm',
]) {
	const dir = 'node_modules/' + name;
	const { version, license } = await Bun.file(dir + '/package.json').json();
	const file =
		name === 'oauth4webapi'
			? 'LICENSE.md'
			: name === 'typebox'
				? 'license'
				: name === '@sqlite.org/sqlite-wasm'
					? 'dist/LICENSE.md'
					: 'LICENSE';
	const terms =
		name === 'wellcrafted'
			? 'https://github.com/wellcrafted-dev/wellcrafted — MIT (same terms as above)'
			: await Bun.file(dir + '/' + file).text();
	notices.push(name + ' ' + version + ' ' + license + '\n' + terms);
}
await Bun.write('dist/NOTICE.txt', notices.join('\n\n'));
