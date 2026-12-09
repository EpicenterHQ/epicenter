// The launcher's five apps: sample records, what each face shows, and what a press does.
// Runs twice: once at build time to draw the first paint, and in the page for every press after.

export type AppName = 'tasks' | 'notes' | 'capture' | 'reading' | 'habits';
type Kind = 'thought' | 'quote' | 'link';
type Task = { id: string; done: boolean; body: string };
type Note = { id: string; title: string; body: string };
type Capture = { id: string; kind: Kind; body: string };
type Book = {
	id: string;
	title: string;
	author: string;
	status: 'want' | 'reading' | 'finished';
	rating?: number;
	body: string;
};
type Habit = { id: string; days: string[]; body: string };
type Row = { id: string; body: string; [field: string]: unknown };
/** An app's last write: which action, which file, and which of its lines changed. */
type Wrote = { action: string; id: string; made: boolean; lines: number[] };
export type State = {
	tasks: Task[];
	notes: Note[];
	capture: Capture[];
	reading: Book[];
	habits: Habit[];
	// What is not in any file: which note is open, which kind is picked, and each app's last write.
	ui: { note: string; kind: Kind; wrote: Partial<Record<AppName, Wrote>> };
};
/** What a press sends: an element's data attributes, or a form's fields. */
export type Input = Record<string, string | undefined>;

const TODAY = '2026-12-09';
const WEEK = [
	'2026-12-03',
	'2026-12-04',
	'2026-12-05',
	'2026-12-06',
	'2026-12-07',
	'2026-12-08',
	'2026-12-09',
];
const LETTER = ['T', 'F', 'S', 'S', 'M', 'T', 'W'];
const DAYNAME = [
	'Thursday',
	'Friday',
	'Saturday',
	'Sunday',
	'Monday',
	'Tuesday',
	'today',
];
const MONTHS = [
	'Jan',
	'Feb',
	'Mar',
	'Apr',
	'May',
	'Jun',
	'Jul',
	'Aug',
	'Sep',
	'Oct',
	'Nov',
	'Dec',
];

// app -> its folder under data/, its fields in the order the file writes them
export const APPS: Record<
	AppName,
	{ name: string; key: string; fields: string[]; hint: string }
> = {
	tasks: {
		name: 'Tasks',
		key: 'tasks',
		fields: ['done'],
		hint: 'Tick a task or add one. Each press writes a file.',
	},
	notes: {
		name: 'Notes',
		key: 'notes',
		fields: ['title'],
		hint: 'Type in the note. Each change rewrites its file.',
	},
	capture: {
		name: 'Capture',
		key: 'captures',
		fields: ['kind'],
		hint: 'Save a thought. It becomes one new file.',
	},
	reading: {
		name: 'Reading log',
		key: 'books',
		fields: ['title', 'author', 'status', 'rating'],
		hint: 'Start a book or rate one. Each press writes a file.',
	},
	habits: {
		name: 'Habits',
		key: 'habits',
		fields: ['days'],
		hint: 'Tick a day. It lands in that habit’s file.',
	},
};
export const APP_NAMES = Object.keys(APPS) as AppName[];

export const initial = (): State => ({
	tasks: [
		{
			id: '2026-12-08T19-05-44-120Z-w2m4q8ad',
			done: false,
			body: 'Fix the bike’s back brake',
		},
		{
			id: '2026-12-09T09-32-31-492Z-9g331zon',
			done: false,
			body: 'Renew passport',
		},
		{
			id: '2026-12-09T09-32-31-518Z-5yuyixys',
			done: false,
			body: 'Email the landlord',
		},
		{
			id: '2026-12-09T09-32-31-542Z-h6be9s03',
			done: true,
			body: 'Book flights to Tokyo',
		},
	],
	notes: [
		{
			id: '2026-12-02T20-11-09-774Z-r7c1mz4e',
			title: 'Questions for the landlord',
			body: 'Can the lease go month to month after June?\nWho fixes the boiler, and how fast?',
		},
		{
			id: '2026-12-06T10-48-37-205Z-b0xk93tn',
			title: 'Sourdough, attempt 4',
			body: '75% hydration was too slack.\nTry 70% and a longer cold proof.',
		},
		{
			id: '2026-12-08T22-17-52-631Z-u5hd2pqa',
			title: 'Trip ideas',
			body: 'Lisbon in March, before the crowds.\n\n- Night train from Madrid\n- The tile museum, on a weekday',
		},
	],
	capture: [
		{
			id: '2026-12-07T07-52-18-044Z-e8n2vw6j',
			kind: 'thought',
			body: 'Ask Dad how he sharpens the kitchen knives.',
		},
		{
			id: '2026-12-08T13-26-40-917Z-m1qz7y3c',
			kind: 'link',
			body: 'https://bun.sh/docs/runtime/shell',
		},
		{
			id: '2026-12-09T08-03-55-360Z-t4s9gk0x',
			kind: 'quote',
			body: 'The days are long but the years are short.',
		},
	],
	reading: [
		{
			id: '2026-10-19T21-30-06-482Z-p3f8dn5v',
			title: 'The Dispossessed',
			author: 'Ursula K. Le Guin',
			status: 'finished',
			rating: 5,
			body: 'Walls, and who they keep in.',
		},
		{
			id: '2026-11-14T08-12-45-093Z-a9w2ro7l',
			title: 'Piranesi',
			author: 'Susanna Clarke',
			status: 'finished',
			rating: 4,
			body: '',
		},
		{
			id: '2026-11-30T19-44-21-758Z-z6j0cb1u',
			title: 'A Pattern Language',
			author: 'Christopher Alexander',
			status: 'reading',
			body: 'Pattern 159: light on two sides of every room.',
		},
		{
			id: '2026-12-05T16-09-33-270Z-h2y5xe8q',
			title: 'The Death and Life of Great American Cities',
			author: 'Jane Jacobs',
			status: 'want',
			body: '',
		},
	],
	habits: [
		{
			id: '2026-11-02T07-00-14-551Z-c4v7ui2m',
			days: [
				'2026-12-03',
				'2026-12-04',
				'2026-12-05',
				'2026-12-07',
				'2026-12-08',
			],
			body: 'Stretch',
		},
		{
			id: '2026-11-02T07-00-48-206Z-n8k1sa6d',
			days: ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09'],
			body: 'Read 20 pages',
		},
		{
			id: '2026-11-20T22-35-02-839Z-y0g3tb9f',
			days: ['2026-12-04', '2026-12-08'],
			body: 'Lights out by 11',
		},
	],
	ui: { note: '2026-12-08T22-17-52-631Z-u5hd2pqa', kind: 'thought', wrote: {} },
});

const e = (s: unknown) =>
	String(s)
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');

// The file exactly as Epicenter writes it: `key: <JSON>` lines, then the body.
const json = (v: unknown) =>
	Array.isArray(v)
		? `[${v.map((x) => JSON.stringify(x)).join(', ')}]`
		: JSON.stringify(v);
function fileText(app: AppName, record: Row) {
	const lines = APPS[app].fields
		.filter((f) => record[f] !== undefined)
		.map((f) => `${f}: ${json(record[f])}`);
	return `---\n${lines.join('\n')}\n---\n${record.body}`;
}
const filePath = (app: AppName, id: string) => `data/${APPS[app].key}/${id}.md`;

function timeId(at = new Date()) {
	const abc = '0123456789abcdefghijklmnopqrstuvwxyz';
	let tail = '';
	for (let i = 0; i < 8; i++) tail += abc[Math.floor(Math.random() * 36)];
	return `${at
		.toISOString()
		.replace(/\.(\d{3})Z$/, '-$1Z')
		.replace(/:/g, '-')}-${tail}`;
}

// ---- small drawings ----
const CHECK =
	'<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
const PLUS =
	'<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
const STAR =
	'<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 3.2l2.7 5.6 6.1.8-4.5 4.3 1.1 6.1L12 17.1 6.6 20l1.1-6.1-4.5-4.3 6.1-.8z" stroke-linejoin="round" stroke-width="1.8"/></svg>';

const tick = (
	on: boolean,
	act: string,
	id: string,
	label: string,
	extra = '',
) =>
	`<button type="button" class="tick" role="checkbox" aria-checked="${on}" data-state="${on ? 'checked' : 'unchecked'}" data-do="${act}" data-id="${id}"${extra} aria-label="${e(label)}">${on ? CHECK : ''}</button>`;
const head = (app: AppName) =>
	`<header class="app-head"><span class="app-mark" aria-hidden="true"></span><p class="app-name">${APPS[app].name}</p></header>`;
const when = (id: string) =>
	`${MONTHS[Number(id.slice(5, 7)) - 1]} ${Number(id.slice(8, 10))}`;

// ---- the App face of each app ----
export const app: Record<AppName, (s: State) => string> = {
	tasks(s) {
		const open = s.tasks.filter((t) => !t.done).length;
		return `${head('tasks')}<div class="app-main">
<form class="add" data-form="tasks.add"><input class="field input" name="title" placeholder="Add a task" aria-label="Add a task" autocomplete="off" enterkeyhint="done"><button type="submit" class="btn key">${PLUS}Add</button></form>
<p class="group-label">${open} to do</p>
<ul class="list" data-divided aria-label="Tasks">${s.tasks
			.map(
				(t) =>
					`<li class="row">${tick(t.done, 'tasks.done', t.id, `Done: ${t.body}`)}<button type="button" class="row-button${t.done ? ' struck' : ''}" tabindex="-1" aria-hidden="true" data-do="tasks.done" data-id="${t.id}">${e(t.body)}</button></li>`,
			)
			.join('')}</ul></div>`;
	},
	notes(s) {
		const note =
			s.notes.find((n) => n.id === s.ui.note) ?? s.notes[s.notes.length - 1];
		if (!note) return '';
		return `<div class="notes-wide">${head('notes')}</div><div class="panes">
<div class="panes-side"><button type="button" class="btn flat flat-tint" data-do="notes.add">${PLUS}New note</button>
<ul class="list" aria-label="Notes">${[...s.notes]
			.reverse()
			.map(
				(n) =>
					`<li class="row"${n.id === note.id ? ' data-open' : ''}><button type="button" class="row-button row-press" data-do="notes.open" data-id="${n.id}"${n.id === note.id ? ' aria-current="true"' : ''}><span class="row-title">${e(n.title)}</span><span class="row-corner">${when(n.id)}</span><span class="row-detail">${e(n.body.split('\n')[0]) || 'Empty'}</span></button></li>`,
			)
			.join('')}</ul></div>
<div class="panes-main"><input class="note-title type-title" data-input="notes.title" data-id="${note.id}" value="${e(note.title)}" aria-label="Title" autocomplete="off"><textarea class="note-body" data-input="notes.body" data-id="${note.id}" aria-label="Note" placeholder="Write here" rows="7">${e(note.body)}</textarea></div>
</div>`;
	},
	capture(s) {
		const kinds = ['thought', 'quote', 'link'];
		return `${head('capture')}<div class="app-main">
<form class="catch" data-form="capture.add"><textarea class="field area" name="body" rows="3" placeholder="What’s on your mind?" aria-label="Capture"></textarea>
<div class="catch-row"><div class="groove" role="radiogroup" aria-label="Kind" data-arrows>${kinds
			.map(
				(k) =>
					`<button type="button" class="groove-option" role="radio" aria-checked="${s.ui.kind === k}" tabindex="${s.ui.kind === k ? 0 : -1}" data-state="${s.ui.kind === k ? 'on' : 'off'}" data-do="capture.kind" data-id="${k}">${k.charAt(0).toUpperCase() + k.slice(1)}</button>`,
			)
			.join(
				'',
			)}</div><button type="submit" class="btn key">Save</button></div></form>
<p class="group-label">Recent</p>
<ul class="list posts" data-divided aria-label="Recent captures">${[
			...s.capture,
		]
			.reverse()
			.map(
				(c) =>
					`<li class="post"><p class="post-meta"><span class="tag" data-tone="second">${c.kind}</span><span class="type-meta">${when(c.id)}</span></p><p class="post-body${c.kind === 'quote' ? ' quote' : ''}${c.kind === 'link' ? ' link' : ''}">${e(c.body)}</p></li>`,
			)
			.join('')}</ul></div>`;
	},
	reading(s) {
		const stars = (b: Book) =>
			`<span class="stars" role="group" aria-label="${b.status === 'finished' ? `Rated ${b.rating} of 5` : 'Rate it to finish'}">${[
				1, 2, 3, 4, 5,
			]
				.map(
					(n) =>
						`<button type="button" class="star" data-on="${(b.rating ?? 0) >= n}" data-do="reading.finish" data-id="${b.id}" data-v="${n}" aria-label="${b.status === 'finished' ? 'Rate' : 'Finish and rate'} ${n} of 5">${STAR}</button>`,
				)
				.join('')}</span>`;
		return `${head('reading')}<div class="app-main">
<form class="add add-two" data-form="reading.add"><input class="field input" name="title" placeholder="Title" aria-label="Title" autocomplete="off"><input class="field input" name="author" placeholder="Author" aria-label="Author" autocomplete="off"><button type="submit" class="btn key">${PLUS}Add</button></form>
<p class="group-label">${s.reading.filter((b) => b.status === 'finished').length} finished of ${s.reading.length}</p>
<ul class="list" data-divided aria-label="Books">${[...s.reading]
			.reverse()
			.map(
				(b) =>
					`<li class="row book"><div class="book-words"><span class="row-title">${e(b.title)}</span><span class="row-detail">${e(b.author)}${b.body ? ` · ${e(b.body)}` : ''}</span></div><div class="book-end">${
						b.status === 'want'
							? `<button type="button" class="btn flat flat-tint small" data-do="reading.start" data-id="${b.id}">Start</button>`
							: `${b.status === 'reading' ? '<span class="tag" data-tone="second">Reading</span>' : ''}${stars(b)}`
					}</div></li>`,
			)
			.join('')}</ul></div>`;
	},
	habits(s) {
		const kept = (h: Habit, i: number) => h.days.includes(WEEK[i] ?? '');
		const streak = (h: Habit) => {
			let n = 0;
			let i = WEEK.length - 1;
			if (!kept(h, i)) i--;
			for (; i >= 0 && kept(h, i); i--) n++;
			return n;
		};
		return `${head('habits')}<div class="app-main">
<form class="add" data-form="habits.add"><input class="field input" name="name" placeholder="A habit to keep" aria-label="A habit to keep" autocomplete="off"><button type="submit" class="btn key">${PLUS}Add</button></form>
<p class="group-label">This week</p>
<ul class="list" data-divided aria-label="Habits">${s.habits
			.map((h) => {
				const n = streak(h);
				return `<li class="row habit"><div class="habit-words"><span class="row-title">${e(h.body)}</span><span class="row-detail">${n > 1 ? `${n} days running` : n === 1 ? '1 day' : 'Not yet this week'}</span></div><div class="days">${WEEK.map(
					(d, i) =>
						`<span class="day${d === TODAY ? ' today' : ''}"><span class="day-letter" aria-hidden="true">${LETTER[i]}</span>${tick(h.days.includes(d), 'habits.tick', h.id, `${h.body}, ${DAYNAME[i]}`, ` data-v="${d}"`)}</span>`,
				).join('')}</div></li>`;
			})
			.join('')}</ul></div>`;
	},
};

// ---- the Files face: every file in the app's folder, as it is on disk ----
export function files(name: AppName, s: State) {
	const records: Row[] = s[name];
	const wrote = s.ui.wrote[name];
	const cards = [...records]
		.reverse()
		.map((r) => {
			const fresh = wrote?.id === r.id ? wrote : undefined;
			const lines = fileText(name, r).split('\n');
			let fence = 0;
			const body = lines
				.map((line, i) => {
					let html: string;
					if (line === '---' && fence < 2) {
						fence++;
						html = '<span class="md-fence">---</span>';
					} else if (fence === 1) {
						const at = line.indexOf(': ');
						html = `<span class="md-key">${e(line.slice(0, at))}</span>: <span class="md-value">${e(line.slice(at + 2))}</span>`;
					} else html = e(line);
					return `<span class="md-line"${fresh?.lines.includes(i) ? ' data-changed' : ''}>${html || ' '}</span>`;
				})
				.join('');
			return `<li class="file"${fresh ? ' data-fresh' : ''}><p class="file-name"><span class="file-id">${r.id}.md</span>${fresh ? `<span class="tag" data-tone="second">${fresh.made ? 'new' : 'changed'}</span>` : ''}</p><pre class="file-text">${body}</pre></li>`;
		})
		.join('');
	return `<p class="files-head"><span class="mono">~/Epicenter/data/${APPS[name].key}/</span><span class="type-meta">${records.length} files · open them in any editor, grep them, commit them</span></p><ul class="files">${cards}</ul>`;
}

// The line at the foot of the window: what the last press wrote.
export function foot(name: AppName, s: State) {
	const w = s.ui.wrote[name];
	if (!w) return `<span class="foot-text">${APPS[name].hint}</span>`;
	return `<span class="foot-text"><b>${name}.${w.action}</b> ${w.made ? 'wrote' : 'changed'} <span class="mono">${filePath(name, w.id)}</span><span class="mono short">…${w.id.slice(-8)}.md</span></span>`;
}

// ---- what a press does: the same change the real action makes to the same file ----
function write(
	s: State,
	name: AppName,
	action: string,
	id: string | undefined,
	change: Record<string, unknown>,
) {
	const rows: Row[] = s[name];
	let record = rows.find((r) => r.id === id);
	const before = record ? fileText(name, record).split('\n') : [];
	const made = !record;
	if (record) Object.assign(record, change);
	else {
		record = { id: timeId(), body: '', ...change };
		rows.push(record);
	}
	const after = fileText(name, record).split('\n');
	const lines = after
		.map((l, i) => (l !== before[i] ? i : -1))
		.filter((i) => i >= 0);
	s.ui.wrote[name] = {
		action,
		id: record.id,
		made,
		lines: made ? [] : lines,
	};
	return record;
}
const blank = (text: string | undefined) => !/\S/.test(text ?? '');

/** Each returns false when the press changes nothing, as the real action refuses the input. */
export const act: Record<
	string,
	(s: State, input: Input) => false | undefined
> = {
	'tasks.add'(s, { title = '' }) {
		if (blank(title)) return false;
		write(s, 'tasks', 'add', undefined, { done: false, body: title.trim() });
	},
	'tasks.done'(s, { id }) {
		const t = s.tasks.find((r) => r.id === id);
		if (!t) return false;
		write(s, 'tasks', 'done', id, { done: !t.done });
	},
	'notes.add'(s) {
		const n = write(s, 'notes', 'add', undefined, {
			title: 'Untitled',
			body: '',
		});
		s.ui.note = n.id;
	},
	'notes.open'(s, { id }) {
		if (id) s.ui.note = id;
	},
	'notes.title'(s, { id, value }) {
		write(s, 'notes', 'write', id, { title: value });
	},
	'notes.body'(s, { id, value }) {
		write(s, 'notes', 'write', id, { body: value });
	},
	'capture.kind'(s, { id }) {
		s.ui.kind = id as Kind;
	},
	'capture.add'(s, { body = '' }) {
		if (blank(body)) return false;
		write(s, 'capture', 'add', undefined, {
			kind: s.ui.kind,
			body: body.trim(),
		});
	},
	'reading.add'(s, { title = '', author = '' }) {
		if (blank(title)) return false;
		write(s, 'reading', 'add', undefined, {
			title: title.trim(),
			author: author.trim(),
			status: 'want',
			body: '',
		});
	},
	'reading.start'(s, { id }) {
		write(s, 'reading', 'start', id, { status: 'reading' });
	},
	'reading.finish'(s, { id, v }) {
		write(s, 'reading', 'finish', id, {
			status: 'finished',
			rating: Number(v),
		});
	},
	'habits.add'(s, { name = '' }) {
		if (blank(name)) return false;
		write(s, 'habits', 'add', undefined, { days: [], body: name.trim() });
	},
	'habits.tick'(s, { id, v }) {
		const h = s.habits.find((r) => r.id === id);
		if (!h || !v) return false;
		const days = h.days.includes(v)
			? h.days.filter((d) => d !== v)
			: [...h.days, v].sort();
		write(s, 'habits', 'tick', id, { days });
	},
};
