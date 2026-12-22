// The launcher in the page: which app is open, which face shows, and redrawing after a press.
import {
	act,
	app,
	type AppName,
	APPS,
	files,
	foot,
	initial,
	type Input,
} from './demo';

type Face = 'app' | 'code' | 'files';

const found = document.querySelector<HTMLElement>('.win');
if (found) start(found);

function start(win: HTMLElement) {
	const need = (selector: string) => win.querySelector(selector) as HTMLElement;
	const body = need('.win-body');
	const where = need('.win-where');
	const footText = need('[data-foot]');
	const seeFiles = need('[data-see]');
	const s = initial();
	const launcher = document.getElementById('apps');
	const demo = win.parentElement;
	const opening = launcher?.parentElement;
	if (!launcher || !demo || !opening) return;
	// Close the space below the icons as the visitor enters the demo.
	const positionWindow = () => {
		const gap =
			opening.getBoundingClientRect().bottom -
			launcher.getBoundingClientRect().bottom;
		demo.style.marginTop = -Math.min(gap, Math.max(0, scrollY) / 2) + 'px';
	};
	positionWindow();
	window.addEventListener('scroll', positionWindow, { passive: true });
	window.addEventListener('resize', positionWindow);
	let cur: AppName = 'tasks';
	let face: Face = 'app';
	const pane = (a: AppName, f: Face) =>
		body.querySelector<HTMLElement>(`.pane[data-app="${a}"][data-face="${f}"]`);

	function show(opening = false) {
		win.dataset.skin = cur;
		for (const p of body.querySelectorAll<HTMLElement>('.pane'))
			p.hidden = !(p.dataset.app === cur && p.dataset.face === face);
		for (const t of document.querySelectorAll<HTMLElement>('.tile'))
			t.setAttribute('aria-pressed', String(t.dataset.open === cur));
		for (const b of win.querySelectorAll<HTMLButtonElement>(
			'button[data-face]',
		)) {
			b.dataset.state = b.dataset.face === face ? 'on' : 'off';
			b.setAttribute('aria-checked', String(b.dataset.face === face));
			b.tabIndex = b.dataset.face === face ? 0 : -1;
		}
		where.textContent = {
			app: `127.0.0.1:4747/apps/${cur}/`,
			code: `~/Epicenter/apps/${cur}/index.ts`,
			files: `~/Epicenter/data/${APPS[cur].key}/`,
		}[face];
		footText.innerHTML = foot(cur, s);
		seeFiles.hidden = face === 'files';
		seeFiles.textContent = s.ui.wrote[cur] ? 'See the file' : 'See the files';
		if (opening) {
			// Reading the width between the two restarts the opening animation.
			body.classList.remove('opening');
			void body.offsetWidth;
			body.classList.add('opening');
		}
	}

	function run(name: string, input: Input, from?: HTMLElement | 'typing') {
		const fn = act[name];
		if (!fn || fn(s, input) === false) return;
		const changed = name.split('.')[0] as AppName;
		const filesPane = pane(changed, 'files');
		const appPane = pane(changed, 'app');
		if (!filesPane || !appPane) return;
		filesPane.innerHTML = files(changed, s);
		if (from === 'typing') {
			// The box you are typing in stays as it is; only its row in the list follows.
			const note = s.notes.find((n) => n.id === input.id);
			const row = appPane.querySelector(`.row-button[data-id="${input.id}"]`);
			const title = row?.querySelector('.row-title');
			const detail = row?.querySelector('.row-detail');
			if (note && title && detail) {
				title.textContent = note.title;
				detail.textContent = note.body.split('\n')[0] || 'Empty';
			}
		} else {
			appPane.innerHTML = app[changed](s);
			// Put the keyboard back where it was.
			let to: HTMLElement | null = null;
			if (from?.matches('form'))
				to = appPane.querySelector(
					`[data-form="${name}"] :is(input, textarea)`,
				);
			else if (name === 'notes.add') to = appPane.querySelector('.note-title');
			else if (from)
				to = appPane.querySelector(
					`[data-do="${name}"][data-id="${from.dataset.id}"]${from.dataset.v ? `[data-v="${from.dataset.v}"]` : ''}:not([tabindex="-1"])`,
				);
			to?.focus({ preventScroll: true });
			if (name === 'notes.add' && to instanceof HTMLInputElement) to.select();
		}
		show();
	}

	document.addEventListener('click', (event) => {
		const t = (event.target as Element).closest<HTMLElement>(
			'[data-open], button[data-face], [data-see], [data-do], [data-copy]',
		);
		if (!t) return;
		if (t.dataset.open) {
			const entering = launcher.getBoundingClientRect().top > innerHeight / 3;
			cur = t.dataset.open as AppName;
			if (entering) face = 'app';
			show(true);
			if (entering) launcher.scrollIntoView({ block: 'start' });
		} else if (t.dataset.face) {
			face = t.dataset.face as Face;
			show(true);
		} else if (t.hasAttribute('data-see')) {
			face = 'files';
			show(true);
			body
				.querySelector('.pane:not([hidden]) [data-fresh]')
				?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
		} else if (t.dataset.do) {
			run(t.dataset.do, { id: t.dataset.id, v: t.dataset.v }, t);
		} else if (t.dataset.copy) {
			const label = t.querySelector('[data-copied]');
			if (!label) return;
			const text = t.dataset.copy;
			void navigator.clipboard
				.writeText(text)
				.then(
					() => {
						label.textContent = 'Copied';
					},
					() => {
						// The clipboard is blocked: the command is still there to select.
						label.textContent = 'Select it';
					},
				)
				.finally(() => {
					setTimeout(() => {
						label.textContent = 'Copy';
					}, 1600);
				});
		}
	});
	document.addEventListener('submit', (event) => {
		const form = (event.target as Element).closest<HTMLFormElement>(
			'[data-form]',
		);
		if (!form?.dataset.form) return;
		event.preventDefault();
		const input: Input = {};
		for (const [key, value] of new FormData(form)) input[key] = String(value);
		run(form.dataset.form, input, form);
	});
	document.addEventListener('input', (event) => {
		const t = (event.target as Element).closest<
			HTMLInputElement | HTMLTextAreaElement
		>('[data-input]');
		if (t?.dataset.input)
			run(t.dataset.input, { id: t.dataset.id, value: t.value }, 'typing');
	});
	// Capture saves on Cmd or Ctrl and Enter, as a text box that sends does.
	document.addEventListener('keydown', (event) => {
		const t = event.target;
		if (
			event.key === 'Enter' &&
			(event.metaKey || event.ctrlKey) &&
			t instanceof HTMLTextAreaElement &&
			t.matches('[data-form] textarea')
		)
			t.form?.requestSubmit();
	});
	// Delegate so Capture's kind switch still works after the app redraws.
	document.addEventListener('keydown', (event) => {
		const group = (event.target as Element).closest('[data-arrows]');
		if (!group) return;
		const step = {
			ArrowRight: 1,
			ArrowDown: 1,
			ArrowLeft: -1,
			ArrowUp: -1,
		}[event.key];
		if (!step) return;
		const all = [...group.querySelectorAll('button')];
		const at = all.indexOf(document.activeElement as HTMLButtonElement);
		if (at < 0) return;
		const next = all[(at + step + all.length) % all.length];
		next?.focus();
		next?.click();
		event.preventDefault();
	});
}
