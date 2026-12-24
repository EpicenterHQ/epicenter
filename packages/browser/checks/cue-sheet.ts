// A stage manager adds cues. Collaborators append spoken or emphasized directions.
import { local } from '@epicenter/browser';
import * as Y from '@y/y';
import { unwrap } from 'wellcrafted/result';

export const sheet = unwrap(await local.yjs('show').open());
document.body.innerHTML = `
 <h1>Rehearsal cues</h1><ol></ol>
 <form>
  <input required aria-label="Direction">
  <label><input type="checkbox">Emphasis</label>
  <button>New cue</button><button value="append">Extend last cue</button>
 </form>
 <output></output><button id="retry" hidden>Retry save</button>`;
const list = document.querySelector('ol')!;
const form = document.querySelector('form')!;
const direction = document.querySelector('input')!;
const emphasis = document.querySelector<HTMLInputElement>('[type=checkbox]')!;
const retry = document.querySelector<HTMLButtonElement>('#retry')!;
const status = document.querySelector('output')!;

// Only detached DOM or bytes leave these synchronous operations.
function snapshot<T extends Uint8Array | HTMLLIElement[]>(
	use: (doc: Y.Doc, cues: Y.Node) => T,
) {
	const doc = Y.createDocFromUpdateV2(sheet.state());
	try {
		return use(doc, doc.get('cues', 'cues'));
	} finally {
		doc.destroy();
	}
}
function render() {
	const rows = snapshot((_, cues) =>
		cues.toArray().map((cue) => {
			if (!(cue instanceof Y.Node) || cue.name !== 'cue')
				throw Error('Invalid cue');
			const row = document.createElement('li');
			for (const run of cue.toDelta().children) {
				if (run.type !== 'insert' || typeof run.insert !== 'string')
					throw Error('Unexpected cue content');
				const span = document.createElement(
					run.format?.bold ? 'strong' : 'span',
				);
				span.textContent = run.insert;
				row.append(span);
			}
			return row;
		}),
	);
	list.replaceChildren(...rows);
}
form.onsubmit = (event) => {
	event.preventDefault();
	const append = event.submitter?.getAttribute('value') === 'append';
	const bytes = snapshot((doc, cues) => {
		const before = Y.encodeStateVector(doc);
		const cue =
			append && cues.length ? cues.toArray().at(-1) : new Y.Node('cue');
		if (!(cue instanceof Y.Node) || cue.name !== 'cue')
			throw Error('Invalid cue');
		if (!append || !cues.length) cues.insert(cues.length, [cue]);
		cue.insert(
			cue.length,
			(cue.length ? ' ' : '') + direction.value,
			emphasis.checked ? { bold: true } : {},
		);
		return Y.encodeStateAsUpdateV2(doc, before);
	});
	unwrap(sheet.apply(bytes));
	form.reset();
};
sheet.subscribe(render);
render();
sheet.onSaveStateChange(({ status: state }) => {
	status.value = state;
	retry.hidden = state !== 'failed';
	for (const button of form.querySelectorAll('button'))
		button.disabled = state === 'failed';
});
retry.onclick = async () => {
	await sheet.retrySave();
};
