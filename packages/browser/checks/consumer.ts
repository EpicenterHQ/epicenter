import {
	cloud,
	field,
	local,
	materialize,
	type Model,
	pull,
	// @ts-expect-error No implicit grant-based remote.
	remote as _removed,
	type Space,
	sync,
} from '@epicenter/browser';
import Type from 'typebox';
import { type Result, unwrap } from 'wellcrafted/result';

// A test should stop on the first failed operation.
function checked<R extends Result<unknown, { message: string }>>(result: R) {
	if (result.error) throw Error(result.error.message);
	return result.data as Extract<R, { error: null }>['data'];
}

import * as browser from '@epicenter/browser';
import * as hosted from '@epicenter/browser/cloud';
import { sqlite } from '@epicenter/browser/worker';

export async function attachments(file: File) {
	const { space } = checked(await hosted.connect({ clientId, space: true }));
	const book = browser.document('book', {
		attachments: { filename: field.text() },
	});
	const doc = checked(await book.open());
	const stop = browser.keepSynced(doc, space);
	stop();
	const id = crypto.randomUUID();
	for (const store of [browser.blobs('images'), space.blobs('images')]) {
		checked(await store.put(id, file));
		checked(await store.get(id)) satisfies Blob | null;
		checked(await store.keys()) satisfies string[];
		checked(await store.delete(id)) satisfies boolean;
	}
	unwrap(await doc.close());
}
void sqlite;
const clientId = 'registered';
export async function approvals() {
	const library = unwrap(await cloud.connect({ clientId, space: true }));
	library.space satisfies Space;
	// @ts-expect-error Space-only approval has no model.
	void library.model;
	const ai = unwrap(await cloud.connect({ clientId, model: true }));
	ai.model satisfies Model;
	// @ts-expect-error Model-only approval has no space.
	void ai.space;
	const both = unwrap(
		await cloud.connect({ clientId, space: true, model: true }),
	);
	both.space satisfies Space;
	both.model satisfies Model;
	// @ts-expect-error No implicit permissions.
	await cloud.connect({ clientId });
	// @ts-expect-error Omit unwanted permissions rather than passing false.
	await cloud.connect({ clientId, space: true, model: false });
	// @ts-expect-error Only literal true requests a permission.
	await cloud.connect({ clientId, space: null, model: true });
	// @ts-expect-error A public client ID is still required.
	await cloud.connect({ space: true });

	const configured = cloud({ clientId });
	const pair: { space: Space; model: Model } = checked(
		await configured.connect(),
	);
	pair.model.disconnect();
	pair.space.disconnect();
	// @ts-expect-error An application must identify itself.
	await cloud();
	// @ts-expect-error A registration cannot change the requested permissions.
	await cloud({ clientId, intelligence: true }).space();
	const space: Space = checked(
		await cloud({ clientId, server: 'https://personal.example' }).space(),
	);
	const renewed = checked(await space.reconnect());
	renewed.name satisfies string;
	renewed.spaceId satisfies string;
	// @ts-expect-error No Intelligence privilege on data.
	renewed.text('question');
	const model = checked(await cloud({ clientId }).model());
	// @ts-expect-error A model has no access to records.
	model.records('lessons');
}
export async function notebook() {
	const ref = local.document('notebook', {
		notes: { edited: field.datetime(), pinned: Type.Optional(field.boolean()) },
		folders: { name: field.text() },
	});
	await using doc = unwrap(await ref.open());
	const id = crypto.randomUUID();
	unwrap(
		doc.collections.notes.create(id, { edited: new Date().toISOString() }),
	);
	const row = unwrap(doc.collections.notes.get(id));
	if (row) {
		row.fields.pinned satisfies boolean | undefined;
		// @ts-expect-error A snapshot is not an untyped metadata dictionary.
		row.fields.name;
	}
	// @ts-expect-error Only declared collections are available here.
	doc.collections.tasks;
	// @ts-expect-error Names belong to folders, not notes.
	doc.collections.notes.patch(id, { name: 'Inbox' });
	const stop = doc.collections.notes.subscribe(id, () => {});
	unwrap(doc.collections.notes.patch(id, { pinned: true }));
	stop();
}

export async function phrasebook() {
	const library = checked(await cloud({ clientId }).space());
	// @ts-expect-error Markdown is an export format only.
	local.markdown('words');
	const reference = local.document('words');
	unwrap(await sync(reference, library));
	const { data: handle, error: openError } = await reference.open();
	if (openError) return openError.message;
	await using words = handle;
	// @ts-expect-error A synchronous scope cannot wait for persistence.
	using _unsafe = handle;
	const phrases = words.collection('phrases');
	unwrap(phrases.set('new', {}));
	unwrap(phrases.text('new').insert(0, 'First'));
	unwrap(await words.whenSaved());
	words.onSaveStateChange((state) => {
		if (state.status === 'failed') state.error.message.toUpperCase();
	});
	// @ts-expect-error References do not own live data.
	reference.entries();
	// @ts-expect-error An open handle is not a reference.
	words.open();
	const name: string = words.name;
	words.encodedSize();
	checked(await local.documents());
	checked(await library.documents());
	const { error } = await sync(words, library);
	if (error?.name === 'DocumentInvalid') {
		const key: string | null = error.key;
		return key;
	}
	if (error) return error.message;
	const custom = await sync(words, async ({ update }) =>
		update
			? {
					data: null,
					error: { name: 'Busy' as const, message: 'Retry', key: 'one' },
				}
			: {
					data: null,
					error: { name: 'Paused' as const, message: 'Wait', retryAfter: 10 },
				},
	);
	if (custom.error?.name === 'Paused') return custom.error.retryAfter;
	const incoming = await pull(words, library);
	if (incoming.error) return incoming.error.name;
	// @ts-expect-error Immutable name.
	words.name = 'renamed';
	// @ts-expect-error The account cannot create a remote document handle.
	library.document(name);
	// @ts-expect-error A handle cannot select a database.
	await local.document({ address: 'https://example.com', exchange() {} });
	// @ts-expect-error A URL is not an editor address.
	void words.address;
	const other = checked(await local.document('other').open());
	const saved = phrases.set('water', { language: 'en' });
	if (saved.error) {
		// @ts-expect-error A storage failure has no record key.
		if (saved.error.name === 'StorageFailed') void saved.error.key;
		return saved.error.message;
	}
	// @ts-expect-error Rows expose detached values only.
	words.node('water');
	unwrap(await words.whenSaved());
	const notes = library.records('notes', {
		pinned: field.boolean(),
		label: Type.Optional(field.text()),
	});
	const note = checked(await notes.get('water'));
	note?.fields.label?.toLowerCase();
	// @ts-expect-error The schema infers a boolean even for a single read.
	note?.fields.pinned.toUpperCase();
	// @ts-expect-error Typed access requires an actual schema at runtime.
	library.records<{ pinned: boolean }>('notes');
	const generic = library.records('notes');
	await generic.write('water', {
		base: null,
		next: { fields: { any: [1, true] }, body: '' },
	});
	const written = await notes.write('water', {
		base: checked(await notes.get('water')),
		next: { fields: { pinned: true }, body: '' },
	});
	if (written.error?.name === 'Conflict')
		written.error.current?.fields.pinned.valueOf();
	// @ts-expect-error A write must protect the version the editor saw.
	await notes.write('water', {
		next: { fields: { pinned: false }, body: 'Water' },
	});
	// @ts-expect-error Raw strings do not carry structured fields.
	await notes.write('water', { base: null, next: 'Water' });
	await notes.write('water', {
		base: null,
		// @ts-expect-error The declared field must remain boolean.
		next: { fields: { pinned: 'yes' }, body: '' },
	});
	// @ts-expect-error Copy policy belongs to the app.
	words.import(other);
	// @ts-expect-error Select a collection first.
	void words.rows;
	// @ts-expect-error Exchanges are explicit.
	other.sync();
	// @ts-expect-error The raw CRDT is private.
	void words.doc;
	// @ts-expect-error Data approval does not include inference.
	void library.intelligence;
	// @ts-expect-error Connections own their credential lifetime.
	void library.expires;

	const ai: Model = checked(await cloud({ clientId }).model());
	ai.id.toUpperCase();
	const renewedModel: Model = checked(await ai.reconnect());
	// @ts-expect-error A reconnected model still has no data access.
	renewedModel.records('cards');
	renewedModel.disconnect();
	// @ts-expect-error A translation component cannot access the library.
	ai.records('cards');
	const question = {
		instructions: 'Translate into Mandarin.',
		messages: [{ role: 'user', content: 'Water' }],
		signal: AbortSignal.timeout(30000),
	} as const;
	const result = await ai.json({
		...question,
		schema: Type.Object({ written: Type.String() }),
	});
	if (!result.error) {
		result.data.written.toUpperCase();
		// @ts-expect-error Only the checked fields are available.
		void result.data.meaning;
	}
	// @ts-expect-error Some providers only support text.
	await ai.transcribe(new ArrayBuffer(6400));
	await checked(await ai.reconnect()).text(question);

	const standalone = checked(await cloud({ clientId }).model());
	// @ts-expect-error An intelligence-only app has no documents.
	standalone.document('words');
	const renewed = checked(await library.reconnect());
	checked(await renewed.documents());
	const reset = checked(await renewed.removeDocument(name));
	reset.generation.toFixed();
	reset.deleted.valueOf();
	// @ts-expect-error Cloud deletion always requires an explicit name.
	await renewed.removeDocument();
	renewed.disconnect();
	checked(await local.removeDocument(name));
	// @ts-expect-error A renewed library must still reject unknown operations.
	renewed.openImaginaryCollection();
	new URL(library.server);
	// @ts-expect-error Ask for a model through the named method.
	checked(await cloud({ clientId, access: 'intelligence' }).space());
	// @ts-expect-error Renewal never changes permissions.
	checked(await library.reconnect({ access: 'intelligence' }));
}
import { local as worker, type Sqlite } from '@epicenter/browser/worker';
export async function buildIndex() {
	const index = checked(await worker.sqlite('tasks'));
	try {
		const db: Sqlite = index;
		db.run('INSERT INTO search VALUES (?)', ['Buy milk']);
		// @ts-expect-error The query contract cannot close the owner's connection.
		db.close();
		// @ts-expect-error The page entry point has no synchronous database.
		local.sqlite('tasks');
	} finally {
		index.close();
	}
}

export async function exchangeOnce() {
	const doc = checked(await local.document('tasks').open());
	const exchange = async (input: { stateVector: string; update?: string }) => {
		if (!input.update)
			return { data: null, error: { name: 'Offline', message: 'Offline' } };
		return {
			data: { stateVector: input.stateVector, update: input.update },
			error: null,
		};
	};
	const account = checked(await cloud({ clientId }).space());
	// @ts-expect-error The first argument must be an editable local document.
	await sync(account, exchange);
	await sync(doc, exchange);
	await sync(doc, checked(await local.document('other').open()));
	// @ts-expect-error Markdown files do not implement document exchange.
	await sync(doc, account.records('tasks'));
	// @ts-expect-error A remote reference has no local editor.
	account.entries();
}

export async function drawing() {
	const drawing = local.document('board');
	await using board = unwrap(await drawing.open());
	// @ts-expect-error No raw document on a session.
	void board.doc;
	// @ts-expect-error Receive external changes through validated sync.
	board.apply(new Uint8Array());
	// @ts-expect-error No binary snapshot on a session.
	board.state();
	unwrap(materialize(board));
	const caption = board.text('caption');
	unwrap(caption.replace(caption.read(), 'A circle'));
	const shapes = board.collection('shapes');
	unwrap(shapes.set('box', { x: 0, y: 0 }));
	unwrap(shapes.patch('box', { x: 5 }));
	unwrap(shapes.text('box').insert(0, 'Exit'));
	unwrap(shapes.text('box').replace('Exit', [{ from: 0, to: 1, insert: 'e' }]));
	board.signal.throwIfAborted();
	// @ts-expect-error A row needs named fields.
	shapes.set('box', 42);
	unwrap(shapes.set('circle', { center: [42, 84] }));
	// @ts-expect-error A live object cannot become a saved attribute.
	shapes.set('time', new Date());
	unwrap(shapes.delete('circle'));
	unwrap(await board.whenSaved());
	unwrap(await sync(drawing, checked(await cloud({ clientId }).space())));
	// @ts-expect-error The application decides how to interpret the state.
	board.entries();
	return shapes.entries();
}
