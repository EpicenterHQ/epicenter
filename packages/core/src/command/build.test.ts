import { afterEach, expect, test } from 'bun:test';
import { realpathSync } from 'node:fs';
import {
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rm,
	symlink,
	writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildPages } from './build.js';
import { loadProgram } from './program.js';
import { createHandler } from './serve.js';

const homes: string[] = [];
afterEach(async () => {
	for (const home of homes.splice(0))
		await rm(home, { recursive: true, force: true });
});

/** The Vite this package tests with, which each home links as its own. */
const VITE = dirname(fileURLToPath(import.meta.resolve('vite/package.json')));

/**
 * A home whose `epicenter.ts` imports each app's page as an app does, with
 * `files` written in it and, unless `vite` is false, Vite in its
 * `node_modules`. Two apps name a page, `tasks` and `chat`; `quiet` names none.
 */
async function setup(files: Record<string, string>, { vite = true } = {}) {
	const folder = realpathSync(
		await mkdtemp(join(tmpdir(), 'epicenter-build-')),
	);
	homes.push(folder);
	const all: Record<string, string> = {
		'epicenter.ts': `import tasks from './apps/tasks/ui/index.html';
import chat from './apps/chat/ui/index.html';
import { defineEpicenter } from '${import.meta.resolve('../epicenter.js')}';
export default defineEpicenter({
	actions: { quiet: {} },
	ui: { '/tasks': tasks, '/chat': chat },
});
`,
		'apps/tasks/ui/index.html':
			'<!doctype html><title>Tasks</title><link rel="manifest" href="./manifest.webmanifest"><script type="module" src="./main.js"></script>',
		'apps/tasks/ui/main.js': 'document.body.append("tasks");',
		'apps/tasks/ui/public/manifest.webmanifest': '{"short_name":"Tasks"}',
		'apps/chat/ui/index.html':
			'<!doctype html><title>Chat</title><script type="module" src="./main.js"></script>',
		'apps/chat/ui/main.js': 'document.body.append("chat");',
		...files,
	};
	for (const [path, text] of Object.entries(all)) {
		await mkdir(join(folder, path, '..'), { recursive: true });
		await writeFile(join(folder, path), text);
	}
	if (vite) {
		await mkdir(join(folder, 'node_modules'));
		await symlink(VITE, join(folder, 'node_modules', 'vite'));
	}
	const { ui, problem } = await loadProgram({ folder, port: 4747 });
	expect(problem).toBeUndefined();
	/** Each app's report, in order: `built`, or Vite's error. */
	const reports: [string, string][] = [];
	const build = (only?: string) =>
		buildPages(folder, ui, only, (app, { error }) =>
			reports.push([app, error ?? 'built']),
		);
	const read = (path: string) =>
		readFile(join(folder, '.epicenter', 'build', path), 'utf8');
	return { folder, ui, build, reports, read };
}

test("every app's page builds with relative URLs into .epicenter/build/<app>/, with public/ as it is", async () => {
	const { build, reports, read, folder } = await setup({});
	expect(await build()).toEqual({ data: null, error: null });
	expect(reports).toEqual([
		['/tasks', 'built'],
		['/chat', 'built'],
	]);
	const html = await read('tasks/index.html');
	const script = html.match(/src="(\.\/assets\/[^"]+\.js)"/)?.[1];
	expect(script).toBeDefined();
	expect(await read(`tasks/${script}`)).toContain('tasks');
	expect(await read('tasks/manifest.webmanifest')).toBe(
		'{"short_name":"Tasks"}',
	);
	expect(await read('chat/index.html')).toContain('./assets/');
	// The page's folder is left as it was: Vite wrote only into the build.
	expect((await readdir(join(folder, 'apps', 'tasks', 'ui'))).sort()).toEqual([
		'index.html',
		'main.js',
		'public',
	]);
});

test("a page that does not build keeps the app's last build, and the others still build", async () => {
	const { build, reports, read, folder } = await setup({});
	await build();
	const before = await read('tasks/index.html');
	await writeFile(join(folder, 'apps', 'tasks', 'ui', 'main.js'), 'call(');
	await writeFile(
		join(folder, 'apps', 'chat', 'ui', 'main.js'),
		'document.body.append("chat again");',
	);
	reports.length = 0;
	const { error } = await build();
	expect(error).toMatchObject({
		name: 'BuildFailed',
		message: '1 of 2 pages did not build: /tasks',
		mounts: ['/tasks'],
	});
	expect(reports.map(([app]) => app)).toEqual(['/tasks', '/chat']);
	expect(reports[0]?.[1]).toContain('main.js');
	expect(reports[1]?.[1]).toBe('built');
	expect(await read('tasks/index.html')).toBe(before);
	// No folder is left half made.
	expect((await readdir(join(folder, '.epicenter', 'build'))).sort()).toEqual([
		'chat',
		'tasks',
	]);
});

test('serve answers the build and shows a rebuild with no restart', async () => {
	const { build, folder, ui } = await setup({});
	const answer = createHandler({ folder, port: 4747 }, { actions: {}, ui });
	const page = async () =>
		(
			await answer(
				new Request('http://127.0.0.1:4747/chat/', {
					headers: { host: '127.0.0.1:4747' },
				}),
			)
		).text();
	expect(await page()).toContain('chat has no build yet');
	await build('/chat');
	expect(await page()).toContain('<title>Chat</title>');
	await writeFile(
		join(folder, 'apps', 'chat', 'ui', 'index.html'),
		'<!doctype html><title>Chat, rebuilt</title>',
	);
	await build('/chat');
	expect(await page()).toContain('<title>Chat, rebuilt</title>');
});

test('a mount builds alone; action names do not select pages', async () => {
	const { build, reports, folder } = await setup({});
	expect(await build('/chat')).toEqual({ data: null, error: null });
	expect(reports).toEqual([['/chat', 'built']]);
	expect(await readdir(join(folder, '.epicenter', 'build'))).toEqual(['chat']);
	expect((await build('/quiet')).error).toMatchObject({
		message: 'No UI mounted at "/quiet"',
	});
	expect(reports).toHaveLength(1);
});

test("the home's vite.config.ts supplies the plugins", async () => {
	const { build, read } = await setup({
		'vite.config.ts': `export default {
	plugins: [{ name: 'mark', transformIndexHtml: (html: string) => html.replace('<title>', '<title>Marked ') }],
};
`,
	});
	await build('/tasks');
	expect(await read('tasks/index.html')).toContain('<title>Marked Tasks');
});

test('screen projects own their working directory, base and staged output', async () => {
	const config = `import { basename, dirname } from 'node:path';
const screen = basename(dirname(process.cwd()));
export default {
	base: '/' + screen + '/',
	plugins: [{ name: 'output', configResolved(config) {
		if (config.build.outDir !== process.env.EPICENTER_SCREEN_OUTPUT) throw Error('wrong output');
	} }],
};`;
	const { build, folder, read, reports } = await setup({
		'vite.config.ts': `throw Error('screen builds must not load the home config')`,
		'apps/tasks/ui/vite.config.mts': config,
		'apps/chat/ui/vite.config.js': config,
	});
	expect((await build()).error).toBeNull();
	const before = await read('tasks/index.html');
	expect(before).toContain('/tasks/assets/');
	expect(await read('chat/index.html')).toContain('/chat/assets/');
	await writeFile(join(folder, 'apps/tasks/ui/main.js'), 'broken(');
	reports.length = 0;
	expect((await build()).error).toMatchObject({ mounts: ['/tasks'] });
	expect(Object.fromEntries(reports)).toMatchObject({
		'/chat': 'built',
		'/tasks': expect.stringContaining('main.js'),
	});
	expect(await read('tasks/index.html')).toBe(before);
});

test('a home without vite does not start, and says so', async () => {
	const { build, folder } = await setup({}, { vite: false });
	expect((await build()).error).toMatchObject({
		name: 'NotStarted',
		message: "epicenter build needs vite in the home's package.json",
	});
	expect(await readdir(folder)).not.toContain('.epicenter');
});
