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
import { buildApps } from './build.js';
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
export default {
	apps: {
		tasks: { description: 'Things to do', actions: {}, ui: tasks },
		quiet: { description: 'No UI', actions: {} },
		chat: { description: 'Talk', actions: {}, ui: chat },
	},
};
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
	const { apps, problem } = await loadProgram({ folder, port: 4747 });
	expect(problem).toBeUndefined();
	/** Each app's report, in order: `built`, or Vite's error. */
	const reports: [string, string][] = [];
	const build = (only?: string) =>
		buildApps(folder, apps, only, (app, { error }) =>
			reports.push([app, error ?? 'built']),
		);
	const read = (path: string) =>
		readFile(join(folder, '.epicenter', 'ui', path), 'utf8');
	return { folder, apps, build, reports, read };
}

test('build --host includes a page that a local build omits', async () => {
	const { folder, read } = await setup({
		'epicenter.ts': `import page from './apps/tasks/ui/index.html';
export default function home({ hosting }) {
	return { apps: { tasks: { description: 'Tasks', actions: {}, ui: hosting ? page : undefined } } };
}`,
	});
	const build = async (...args: string[]) => {
		const child = Bun.spawn(
			[process.execPath, join(import.meta.dir, 'bin.ts'), 'build', ...args],
			{ cwd: folder, stdout: 'ignore', stderr: 'pipe' },
		);
		const error = await new Response(child.stderr).text();
		expect(await child.exited, error).toBe(0);
	};
	await build();
	expect(
		await Bun.file(join(folder, '.epicenter/ui/tasks/index.html')).exists(),
	).toBe(false);
	await build('--host');
	expect(await read('tasks/index.html')).toContain('<title>Tasks</title>');
}, 15000);

test("every app's page builds with relative URLs into .epicenter/ui/<app>/, with public/ as it is", async () => {
	const { build, reports, read, folder } = await setup({});
	expect(await build()).toEqual({ data: null, error: null });
	expect(reports).toEqual([
		['tasks', 'built'],
		['chat', 'built'],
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
		message: '1 of 2 apps did not build: tasks',
		apps: ['tasks'],
	});
	expect(reports.map(([app]) => app)).toEqual(['tasks', 'chat']);
	expect(reports[0]?.[1]).toContain('main.js');
	expect(reports[1]?.[1]).toBe('built');
	expect(await read('tasks/index.html')).toBe(before);
	// No folder is left half made.
	expect((await readdir(join(folder, '.epicenter', 'ui'))).sort()).toEqual([
		'chat',
		'tasks',
	]);
});

test('serve answers the build and shows a rebuild with no restart', async () => {
	const { build, folder, apps } = await setup({});
	const answer = createHandler({ folder, port: 4747 }, { apps });
	const page = async () =>
		(
			await answer(
				new Request('http://127.0.0.1:4747/apps/chat/', {
					headers: { host: '127.0.0.1:4747' },
				}),
			)
		).text();
	expect(await page()).toContain('chat has no build yet');
	await build('chat');
	expect(await page()).toContain('<title>Chat</title>');
	await writeFile(
		join(folder, 'apps', 'chat', 'ui', 'index.html'),
		'<!doctype html><title>Chat, rebuilt</title>',
	);
	await build('chat');
	expect(await page()).toContain('<title>Chat, rebuilt</title>');
});

test('a named app builds alone; an unknown name or an app with no UI does not start', async () => {
	const { build, reports, folder } = await setup({});
	expect(await build('chat')).toEqual({ data: null, error: null });
	expect(reports).toEqual([['chat', 'built']]);
	expect(await readdir(join(folder, '.epicenter', 'ui'))).toEqual(['chat']);
	expect((await build('nobody')).error).toMatchObject({
		name: 'NotStarted',
		message: 'There is no app "nobody"',
	});
	expect((await build('quiet')).error).toMatchObject({
		name: 'NotStarted',
		message: 'quiet has no UI to build: its app returns no ui',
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
	await build('tasks');
	expect(await read('tasks/index.html')).toContain('<title>Marked Tasks');
});

test('a home without vite does not start, and says so', async () => {
	const { build, folder } = await setup({}, { vite: false });
	expect((await build()).error).toMatchObject({
		name: 'NotStarted',
		message: "epicenter build needs vite in the home's package.json",
	});
	expect(await readdir(folder)).not.toContain('.epicenter');
});
