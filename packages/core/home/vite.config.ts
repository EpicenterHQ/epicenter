import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwind from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	root: import.meta.dirname,
	base: '/apps/home.ui/',
	plugins: [svelte(), tailwind()],
	build: { outDir: '../dist/home', emptyOutDir: true },
});
