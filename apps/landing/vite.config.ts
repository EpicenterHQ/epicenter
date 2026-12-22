import path from 'node:path';

import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { build, defineConfig, type Plugin } from 'vite';

/**
 * Bundles plain browser scripts imported with `?client` into standalone
 * fingerprinted assets, so `csr = false` pages run small vanilla scripts
 * without shipping any Svelte runtime.
 */
function clientScripts(): Plugin {
	let command: 'serve' | 'build' = 'serve';
	let root = '';
	return {
		name: 'client-scripts',
		enforce: 'pre',
		configResolved(config) {
			command = config.command;
			root = config.root;
		},
		handleHotUpdate({ server }) {
			// Pages set `csr = false`, so there is no client-side Svelte HMR runtime.
			server.ws.send({ type: 'full-reload' });
			return [];
		},
		async resolveId(source, importer) {
			if (!source.endsWith('?client')) return;
			const resolved = await this.resolve(
				source.slice(0, -'?client'.length),
				importer,
			);
			return resolved ? `\0client:${resolved.id}` : null;
		},
		async load(id) {
			if (!id.startsWith('\0client:')) return;
			const file = id.slice('\0client:'.length);
			if (command === 'serve') {
				const url = '/' + path.relative(root, file).replaceAll('\\', '/');
				return `export default ${JSON.stringify(url)};`;
			}
			const built = await build({
				configFile: false,
				logLevel: 'silent',
				build: {
					write: false,
					minify: true,
					rolldownOptions: {
						input: file,
						output: { format: 'es' },
					},
				},
			});
			const outputs = Array.isArray(built) ? built : [built];
			const items = outputs.flatMap((out) =>
				'output' in out ? out.output : [],
			);
			const chunk = items.length === 1 ? items[0] : undefined;
			if (!chunk || chunk.type !== 'chunk' || !chunk.isEntry) {
				throw new Error(
					`Expected a single self-contained entry chunk for client script ${file}, got ${items.length} outputs`,
				);
			}
			this.addWatchFile(file);
			for (const dep of chunk.moduleIds) {
				if (!dep.startsWith('\0')) this.addWatchFile(dep);
			}
			const name = `${path.basename(file, path.extname(file))}.js`;
			const ref = this.emitFile({ type: 'asset', name, source: chunk.code });
			return `export default import.meta.ROLLUP_FILE_URL_${ref};`;
		},
	};
}

export default defineConfig({
	plugins: [
		clientScripts(),
		sveltekit({
			compilerOptions: { runes: true },
			adapter: adapter({ pages: 'dist', assets: 'dist' }),
			files: { assets: 'public' },
			paths: { origin: 'https://epicenter.so', relative: false },
		}),
	],
});
