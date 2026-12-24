// Compile this consumer against the public SDK. Never open an approval window in a type check.
import {
	connect,
	intelligence,
	local,
	materialize,
	pull,
	// @ts-expect-error Open by name offline. A saved account ID is unnecessary.
	resume,
	sync,
} from '@epicenter/browser';
// @ts-expect-error Destinations are no longer part of local identity.
import type { RemoteDocument } from '@epicenter/browser';
import Type from 'typebox';
import { type Result, unwrap } from 'wellcrafted/result';

// A test should stop on the first failed operation.
function checked<R extends Result<unknown, { message: string }>>(result: R) {
	if (result.error) throw Error(result.error.message);
	return result.data as Extract<R, { error: null }>['data'];
}

export async function phrasebook() {
	const library = checked(await connect());
	const reference = local.markdown('words');
	unwrap(await sync(reference, library));
	const { data: handle, error: openError } = await reference.open();
	if (openError) return openError.message;
	await using words = handle;
	// @ts-expect-error A synchronous scope cannot wait for persistence.
	using unsafe = handle;
	unwrap(words.set('new', { fields: {}, body: 'First' }));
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
	checked(await local.documents('markdown'));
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
	await local.markdown({ address: 'https://example.com', exchange() {} });
	// @ts-expect-error A URL is not an editor address.
	words.address;
	const other = checked(await local.markdown('other').open());
	const saved = await words.set('water', {
		fields: { language: 'en' },
		body: 'Water',
	});
	if (saved.error) {
		if (saved.error.name === 'FilenameConflict') saved.error.key.toUpperCase();
		// @ts-expect-error A storage failure has no record key.
		if (saved.error.name === 'StorageFailed') saved.error.key;
		return saved.error.message;
	}
	words.node('water')?.insert(5, '!');
	// @ts-expect-error Rich content cannot be serialized as Markdown text.
	words.node('water')?.insert(0, ['embed']);
	unwrap(await words.whenSaved());
	const notes = library.records('notes');
	const written = await notes.write('water', {
		base: checked(await notes.get('water')),
		next: '',
	});
	if (written.error?.name === 'Conflict') written.error.current?.trim();
	// @ts-expect-error A write must protect the version the editor saw.
	await notes.write('water', { next: 'Water' });
	// @ts-expect-error Copy policy belongs to the app.
	words.import(other);
	// @ts-expect-error Document methods operate directly on Markdown.
	words.rows;
	// @ts-expect-error Exchanges are explicit.
	other.sync();
	// @ts-expect-error The raw CRDT is private.
	words.doc;
	// @ts-expect-error Data approval does not include inference.
	library.intelligence.text;

	const ai = checked(await library.intelligence());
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
		result.data.meaning;
	}
	// @ts-expect-error Some providers only support text.
	await ai.transcribe(new ArrayBuffer(6400));
	await checked(await ai.reconnect()).text(question);

	const standalone = checked(await intelligence());
	// @ts-expect-error An intelligence-only app has no documents.
	standalone.document('words');
	const renewed = checked(await library.reconnect());
	checked(await renewed.documents());
	renewed.disconnect();
	checked(await local.removeDocument(name, 'markdown'));
	// @ts-expect-error A renewed library must still reject unknown operations.
	renewed.openImaginaryCollection();
	new URL(library.accountURL);
	// @ts-expect-error Ask for a model through the named method.
	checked(await connect({ access: 'intelligence' }));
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
	const doc = checked(await local.markdown('tasks').open());
	const exchange = async (input: { stateVector: string; update?: string }) => {
		if (!input.update)
			return { data: null, error: { name: 'Offline', message: 'Offline' } };
		return {
			data: { stateVector: input.stateVector, update: input.update },
			error: null,
		};
	};
	const account = checked(await connect());
	// @ts-expect-error The first argument must be an editable local document.
	await sync(account, exchange);
	await sync(doc, exchange);
	await sync(doc, checked(await local.markdown('other').open()));
	// @ts-expect-error Markdown files do not implement document exchange.
	await sync(doc, account.records('tasks'));
	// @ts-expect-error A remote reference has no local editor.
	account.entries();
}

export async function drawing(update: Uint8Array) {
	const drawing = local.document('board');
	await using board = unwrap(await drawing.open());
	unwrap(board.apply(update));
	board.doc.transact(() => board.doc.get('meta').setAttr('revision', 1));
	// @ts-expect-error Persistence owns the document identity.
	board.doc = board.doc;
	unwrap(materialize(board)).get('board/meta/index.md');
	const caption = board.text('caption');
	unwrap(caption.replace(caption.read(), 'A circle'));
	const shapes = board.collection('shapes');
	unwrap(shapes.set('box', { x: 0, y: 0 }));
	unwrap(shapes.update('box', { x: 5 }));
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
	unwrap(await sync(drawing, checked(await connect())));
	// @ts-expect-error The application decides how to interpret the state.
	board.entries();
	return board.state();
}
