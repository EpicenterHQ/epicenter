// The Code face: each app's source as it was run, and the lines of epicenter.ts that add it.
// The sources are stored as text in ./home, so no formatter can change a line count this page states.
import { APP_NAMES, type AppName, APPS } from './demo';
import epicenterSource from './home/epicenter.ts.txt?raw';

const sources = import.meta.glob<string>('./home/apps/*/index.ts.txt', {
	query: '?raw',
	import: 'default',
	eager: true,
});
const epicenter = epicenterSource.trimEnd().split(/\r?\n/);

type Line = { n: number | null; text: string };

const e = (t: string) =>
	t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Colors comments, strings and keywords; everything else is the page's ink. */
function paint(line: string) {
	let out = '';
	let last = 0;
	const re =
		/(\/\/.*$)|('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")|\b(import|export|from|function|return|const|async|await|type|as|default|if|new)\b/g;
	for (const m of line.matchAll(re)) {
		out += e(line.slice(last, m.index));
		out += `<span class="tk-${m[1] ? 'c' : m[2] ? 's' : 'k'}">${e(m[0])}</span>`;
		last = m.index + m[0].length;
	}
	return out + e(line.slice(last));
}
const codeLines = (lines: Line[]) =>
	lines
		.map((l) =>
			l.n === null
				? '<span class="ln gap"> </span>'
				: `<span class="ln" data-n="${l.n}">${paint(l.text) || ' '}</span>`,
		)
		.join('');

/** The lines of epicenter.ts that belong to one app: its import, its data folder and its entry. */
function excerpt(app: AppName) {
	const picked: number[] = [];
	epicenter.forEach((line, i) => {
		if (line.includes(`from './apps/${app}'`)) picked.push(i);
		if (line === `    ${app}: ${app}(data),`) picked.push(i);
	});
	const start = epicenter.findIndex((l) =>
		l.startsWith(`  ${APPS[app].key}: {`),
	);
	if (start < 0)
		throw new Error(`Missing ${APPS[app].key} block in epicenter.ts`);
	let end = start;
	if (!epicenter[start]?.trimEnd().endsWith('},')) {
		while (++end < epicenter.length && epicenter[end] !== '  },');
		if (end >= epicenter.length) {
			throw new Error(`Unterminated ${APPS[app].key} block in epicenter.ts`);
		}
	}
	for (let i = start; i <= end; i++) picked.push(i);
	picked.sort((a, b) => a - b);
	const lines: Line[] = [];
	picked.forEach((i, at) => {
		if (at > 0 && i !== (picked[at - 1] ?? 0) + 1)
			lines.push({ n: null, text: '' });
		lines.push({ n: i + 1, text: epicenter[i] ?? '' });
	});
	return { lines, count: picked.length };
}

function read(app: AppName) {
	const index = (sources[`./home/apps/${app}/index.ts.txt`] ?? '')
		.trimEnd()
		.split(/\r?\n/);
	const added = excerpt(app);
	return {
		/** Lines in apps/<app>/index.ts. */
		own: index.length,
		/** Lines in epicenter.ts that add the app. */
		added: added.count,
		total: index.length + added.count,
		face: `<div class="code-face">
<figure class="code"><figcaption><span class="mono">apps/${app}/index.ts</span><span class="type-meta">${index.length} lines · every action</span></figcaption><pre tabindex="0"><code>${codeLines(index.map((text, i) => ({ n: i + 1, text })))}</code></pre></figure>
<figure class="code"><figcaption><span class="mono">epicenter.ts</span><span class="type-meta">${added.count} more lines add it to your Epicenter · ${index.length + added.count} in all</span></figcaption><pre tabindex="0"><code>${codeLines(added.lines)}</code></pre></figure>
</div>`,
	};
}

export const code = Object.fromEntries(
	APP_NAMES.map((app) => [app, read(app)]),
) as Record<AppName, ReturnType<typeof read>>;
