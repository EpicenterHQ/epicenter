// A stage manager adds cues. Collaborators append spoken or emphasized directions.
import { type Exchange, local, sync } from '@epicenter/browser';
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

const directions = sheet.collection('directions');

// Each addition has its own identity. Concurrent extensions to the same
// cue share a position and use their IDs to break the tie on both devices.
function ordered() {
	return directions
		.entries()
		.sort(
			([a, left], [b, right]) =>
				Number(left.fields.order) - Number(right.fields.order) ||
				(a < b ? -1 : a > b ? 1 : 0),
		);
}
function render() {
	const rows = new Map<string, HTMLLIElement>();
	for (const [, { fields, body }] of ordered()) {
		if (typeof fields.cue !== 'string') continue;
		const row = rows.get(fields.cue) ?? document.createElement('li');
		const span = document.createElement(fields.bold ? 'strong' : 'span');
		span.textContent = body;
		if (row.childNodes.length) row.append(' ');
		row.append(span);
		rows.set(fields.cue, row);
	}
	list.replaceChildren(...rows.values());
}
form.onsubmit = (event) => {
	event.preventDefault();
	const last = ordered().at(-1)?.[1].fields;
	const id = crypto.randomUUID();
	const cue =
		event.submitter?.getAttribute('value') === 'append' &&
		typeof last?.cue === 'string'
			? last.cue
			: id;
	unwrap(
		directions.set(id, {
			cue,
			order: Number(last?.order ?? 0) + 1,
			bold: emphasis.checked,
		}),
	);
	unwrap(directions.text(id).insert(0, direction.value));
	form.reset();
};
export async function exchangeSheet(peer: Exchange) {
	return (await sync(sheet, peer)).error?.name ?? null;
}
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
