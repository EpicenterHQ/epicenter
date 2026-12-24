// A stage manager adds cues. Collaborators append spoken or emphasized directions.
import { local } from '@epicenter/browser';
import * as Y from '@y/y';
import { unwrap } from 'wellcrafted/result';

export const sheet = unwrap(await local.document('show').open());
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

const { doc } = sheet;
if (!(doc instanceof Y.Doc)) throw Error('Expected native Yjs');
const cues = doc.get('cues', 'cues');
function render() {
	const rows = cues.toArray().map((cue) => {
		if (!(cue instanceof Y.Node) || cue.name !== 'cue')
			throw Error('Invalid cue');
		const row = document.createElement('li');
		for (const run of cue.toDelta().children) {
			if (run.type !== 'insert' || typeof run.insert !== 'string')
				throw Error('Unexpected cue content');
			const span = document.createElement(run.format?.bold ? 'strong' : 'span');
			span.textContent = run.insert;
			row.append(span);
		}
		return row;
	});
	list.replaceChildren(...rows);
}
form.onsubmit = (event) => {
	event.preventDefault();
	const append = event.submitter?.getAttribute('value') === 'append';
	sheet.doc.transact(() => {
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
	});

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
