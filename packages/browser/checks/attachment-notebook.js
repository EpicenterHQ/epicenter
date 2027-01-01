import * as browser from '@epicenter/browser';

// Keep error handling at the example's command boundary.
function unwrap({ data, error }) {
	if (error) throw Error(error.message);
	return data;
}

export async function openNotebook() {
	const notebook = browser.document('field-notebook', {
		notes: { title: browser.field.text() },
		attachments: { note: browser.field.text(), filename: browser.field.text() },
	});
	const doc = unwrap(await notebook.open());
	const { notes, attachments } = doc.collections;
	const files = browser.blobs('field-notebook-files');

	async function save() {
		unwrap(await doc.whenSaved());
	}

	async function link(note, id, filename) {
		if (!unwrap(notes.get(note))) throw Error('Note not found');
		if (!unwrap(await files.get(id))) throw Error('File not on this device');
		unwrap(attachments.create(id, { note, filename }));
		await save();
	}

	return {
		async write(title, body) {
			const id = crypto.randomUUID();
			unwrap(notes.create(id, { title }));
			unwrap(notes.text(id).insert(0, body));
			await save();
			return id;
		},
		async attach(note, file) {
			// Each new file gets a fresh ID. Never replace bytes behind a shared ID.
			const id = crypto.randomUUID();
			unwrap(await files.put(id, file));
			await link(note, id, file.name);
			return id;
		},
		read(note) {
			const row = unwrap(notes.get(note));
			if (!row) return null;
			const links = attachments
				.entries()
				.map(unwrap)
				.filter((row) => row.fields.note === note);
			return { title: row.fields.title, body: row.body, attachments: links };
		},
		async file(id) {
			return unwrap(await files.get(id));
		},
		async inventory() {
			// A crash between put and link leaves recoverable bytes. Never auto-delete:
			// another device might still have a reference we haven't received.
			const local = new Set(unwrap(await files.keys()));
			const linked = new Set(
				attachments.entries().map((result) => unwrap(result).key),
			);
			return {
				missing: [...linked].filter((id) => !local.has(id)),
				unlinked: [...local].filter((id) => !linked.has(id)),
			};
		},
		recover: link,
		async sync(space) {
			// Only offer transfers to the destination accepted by this replica.
			unwrap(await browser.sync(doc, space));
			await save();
			const remote = space.blobs('field-notebook-files');
			function requireLink(id) {
				if (!unwrap(attachments.get(id))) throw Error('Attachment not found');
			}
			return {
				async upload(id) {
					requireLink(id);
					const file = unwrap(await files.get(id));
					if (!file) throw Error('File not on this device');
					// A lost response is inconclusive. Only retry on request, with the same ID and bytes.
					unwrap(await remote.put(id, file));
				},
				async download(id) {
					requireLink(id);
					if (unwrap(await files.get(id))) return true;
					const file = unwrap(await remote.get(id));
					if (!file) return false;
					unwrap(await files.put(id, file));
					return true;
				},
				async uploaded() {
					return unwrap(await remote.keys());
				},
			};
		},
		async close() {
			unwrap(await doc.close());
		},
	};
}
