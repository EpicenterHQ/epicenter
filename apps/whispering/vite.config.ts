import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { type Connect, defineConfig, searchForWorkspaceRoot } from 'vite';

/** The dev port `src-tauri/tauri.dev.conf.json` loads. */
const PORT = 1420;

// The browser library's Turso worker uses SharedArrayBuffer.
const headers = {
	'Cross-Origin-Opener-Policy': 'same-origin',
	'Cross-Origin-Embedder-Policy': 'require-corp',
};

// Kit handles HTML before Vite's own static-file headers apply.
function isolate({ middlewares }: { middlewares: Connect.Server }) {
	middlewares.use((_request, response, next) => {
		for (const [name, value] of Object.entries(headers))
			response.setHeader(name, value);
		next();
	});
}

export default defineConfig({
	// Turso pins 1.8.1; Bun's peer resolution otherwise loads a different
	// worker pool implementation via @napi-rs/wasm-runtime.
	resolve: { dedupe: ['@emnapi/core', '@emnapi/runtime'] },
	optimizeDeps: { exclude: ['@tursodatabase/database-wasm'] },
	plugins: [
		{
			name: 'whispering-isolation',
			configureServer: isolate,
			configurePreviewServer: isolate,
		},
		sveltekit({
			compilerOptions: { runes: true },
			// Tauri loads `index.html` for both the main window and the pill.
			adapter: adapter({ fallback: 'index.html' }),
		}),
		tailwindcss(),
	],
	server: {
		port: PORT,
		strictPort: true,
		host: 'localhost',
		// SvelteKit allows only the app's own folders; `@epicenter/core` is
		// built in a sibling workspace package.
		fs: { allow: [searchForWorkspaceRoot(process.cwd())] },
	},
	// Tauri prints its own errors; keep Vite from clearing them.
	clearScreen: false,
});
