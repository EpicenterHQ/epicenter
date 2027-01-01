import { document as openDocument, field, sync } from '@epicenter/browser';
import { connect, type Space } from '@epicenter/browser/cloud';

// Optional: supply the issuer origin and public ID from its administrator.
const registration = { server: '', clientId: '' };

const notebook = openDocument('starter-notebook', {
	notes: { created: field.datetime() },
});

const picker = document.querySelector<HTMLSelectElement>('#notes')!;
const add = document.querySelector<HTMLButtonElement>('#add')!;
const editor = document.querySelector<HTMLTextAreaElement>('#body')!;
const save = document.querySelector('#save')!;
const retry = document.querySelector<HTMLButtonElement>('#retry')!;
const account = document.querySelector<HTMLButtonElement>('#connect')!;
const exchange = document.querySelector<HTMLButtonElement>('#sync')!;
const cloud = document.querySelector('#cloud')!;

async function start() {
	const { data, error } = await notebook.open();
	if (error) {
		save.textContent =
			error.name === 'DocumentBusy'
				? 'Close the other notebook tab and reload.'
				: error.message;
		return;
	}

	const doc = data;
	const notes = doc.collections.notes;
	let displayed = '';
	let rejected = '';
	let syncing = false;
	let connecting = false;
	let space: Space | undefined;

	function update() {
		const state = doc.saveState;
		const paused = syncing || !!rejected || state.status === 'failed';
		add.disabled = paused;
		picker.disabled = paused || !picker.value;
		editor.readOnly = paused || !picker.value;
		exchange.disabled = paused || !space || state.status !== 'saved';
		account.disabled = syncing || connecting;
		retry.hidden = state.status !== 'failed';
		if (rejected) save.textContent = rejected;
		else if (state.status === 'failed')
			save.textContent = 'Not saved: ' + state.error.message;
		else
			save.textContent =
				state.status === 'saving' ? 'Saving…' : 'Saved in this browser';
	}

	function refresh(selected = picker.value) {
		const rows = [];
		for (const { data, error } of notes.entries()) {
			if (error) {
				rejected = 'Cannot read notebook: ' + error.message;
				return update();
			}
			rows.push(data);
		}
		rows.sort((a, b) => b.fields.created.localeCompare(a.fields.created));
		picker.replaceChildren(
			...rows.map(
				({ key, body, fields }) =>
					new Option(
						title(body) || new Date(fields.created).toLocaleString(),
						key,
					),
			),
		);
		const current = rows.find((row) => row.key === selected) ?? rows[0];
		picker.value = current?.key ?? '';
		displayed = current?.body ?? '';
		editor.value = displayed;
		update();
	}

	add.onclick = () => {
		const id = crypto.randomUUID();
		const { error } = notes.create(id, { created: new Date().toISOString() });
		if (error) {
			save.textContent = error.message;
			return;
		}
		refresh(id);
		editor.focus();
	};
	picker.onchange = () => refresh();
	editor.oninput = () => {
		const next = editor.value;
		const { error } = notes.text(picker.value).replace(displayed, next);
		if (error) {
			rejected = 'Copy your unsaved draft before reloading. ' + error.message;
			return update();
		}
		displayed = next;
		picker.selectedOptions[0]!.text = title(next) || 'Untitled';
	};
	doc.onSaveStateChange(update);
	retry.onclick = async () => {
		const { error } = await doc.retrySave();
		if (error)
			save.textContent = 'Copy your draft before closing. ' + error.message;
	};
	refresh();

	if (
		!registration.clientId ||
		!registration.server ||
		location.protocol !== 'https:'
	) {
		cloud.textContent =
			'To connect, set server and clientId in notebook.ts and serve over HTTPS.';
		account.hidden = true;
		return;
	}

	account.onclick = async () => {
		if (space) {
			space.disconnect();
			space = undefined;
			account.textContent = 'Connect';
			cloud.textContent = 'Disconnected. Local notes are still here.';
			return update();
		}
		connecting = true;
		update();
		cloud.textContent = 'Waiting for approval…';
		const { data, error } = await connect({ ...registration, space: true });
		connecting = false;
		if (error) cloud.textContent = error.message;
		else {
			space = data.space;
			account.textContent = 'Disconnect';
			cloud.textContent =
				'Connected to ' + space.name + '. No notes exchanged.';
		}
		update();
	};

	exchange.onclick = async () => {
		if (!space) return;
		syncing = true;
		update();
		cloud.textContent = 'Syncing with ' + space.name + '…';
		const { error } = await sync(notebook, space);
		cloud.textContent = error
			? error.message
			: 'Synced once with ' + space.name;
		syncing = false;
		// Incoming edits may have merged even if the upload failed.
		refresh();
	};
}

function title(body: string) {
	return body.slice(0, 60).split('\n')[0]?.trim();
}

void start();
