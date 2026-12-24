import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwind from '@tailwindcss/vite';
import { parse } from 'svelte/compiler';
import { build } from 'vite';

import { version } from '../package.json';

const guide = {
	History:
		'Filter a list in place with ToggleGroup. Star a recording or open a row to read its transcript.',
	Tasks:
		'Check off a task or add one. Roomy rows enlarge the completion target. Only Add lifts.',
	Document:
		'Write a title and switch panels with Tabs. ButtonGroup joins related page commands.',
	Conversation:
		'Thread follows new messages. Reply owns the keyboard and the app clears its draft after sending.',
	Accounts:
		'Section groups the accounts on the page. Each Card holds one account’s settings. Mute both accounts or change them individually.',
	Preferences:
		'Match each label to its control with for and id. Change a setting to enable Save and Reset.',
	Actions:
		'Use a dialog for editing. Reserve irreversible confirmation for the final step. Expand Storage to try it.',
	Commands:
		'Find a note by name, or use the keyboard to go home. Escape should dismiss only the top layer.',
	Reader:
		'Open a note and use Back at narrow widths. The sidebar holds topics and the panes hold the list and reader.',
	Activity:
		'Use Nav for destinations with their own address. Pick a project, then try browser Back.',
	Editor:
		'Drag the divider, or focus it and use the arrow keys. Edit the draft to see the preview update.',
};

// Compare the shipped exports with the actual component tags in the displayed examples.
const barrel = await Bun.file('dist/index.js').text();
// Component exports use PascalCase. Constants such as UNDO_MS use all caps.
const parts = new Bun.Transpiler({ loader: 'js' })
	.scan(barrel)
	.exports.filter((name) => /^[A-Z].*[a-z]/.test(name));
const examples = await Promise.all(
	Object.entries(guide).map(async ([name, hint]) => {
		const source = await Bun.file(`gallery/examples/${name}.svelte`).text();
		const tags = new Set<string>();
		function visit(node: unknown) {
			if (!node || typeof node !== 'object') return;
			if ('type' in node && node.type === 'Component' && 'name' in node) {
				tags.add(String(node.name).split('.')[0]!);
			}
			for (const child of Object.values(node)) visit(child);
		}
		visit(parse(source, { modern: true }).fragment);
		return { name, hint, parts: parts.filter((part) => tags.has(part)) };
	}),
);
const missing = parts.filter(
	(name) => !examples.some((example) => example.parts.includes(name)),
);
if (missing.length) throw Error(`Add an example for ${missing.join(', ')}`);

// One portable file works offline and in a sandbox without a dev server.
const result = await build({
	root: import.meta.dir,
	configFile: false,
	plugins: [svelte({ configFile: false }), tailwind()],
	define: {
		__VERSION__: JSON.stringify(version),
		__EXAMPLES__: JSON.stringify(examples),
	},
	build: {
		write: false,
		assetsInlineLimit: Number.MAX_SAFE_INTEGER,
		cssCodeSplit: false,
		rolldownOptions: {
			input: `${import.meta.dir}/main.ts`,
			output: { format: 'iife' },
		},
	},
});
if (!('output' in result)) throw Error('Expected a single gallery bundle');
const js = result.output.find((file) => file.type === 'chunk');
const css = result.output.find(
	(file) => file.type === 'asset' && file.fileName.endsWith('.css'),
);
if (!js || css?.type !== 'asset' || result.output.length !== 2)
	throw Error('Expected one script and one stylesheet');
const storage = await Bun.file('gallery/storage.js').text();
const path = 'gallery/dist/index.html';
await Bun.write(
	path,
	`<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Epicenter UI</title><style>${String(css.source).replace(/<\/style/gi, '<\\/style')}</style>
<body><script>${storage}</script><script>${js.code.replace(/<\/script/gi, '<\\/script')}</script></body></html>`,
);
console.log(path, parts.length, 'components in', examples.length, 'examples');
