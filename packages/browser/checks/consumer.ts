// Compile this consumer against the public SDK. Never open an approval window in a type check.
import {
	ConfirmationRequired,
	connect,
	DocumentError,
	intelligence,
	local,
	pull,
	// @ts-expect-error Open by name offline. A saved account ID is unnecessary.
	resume,
	sync,
} from '@epicenter/browser';
// @ts-expect-error Destinations are no longer part of local identity.
import type { RemoteDocument } from '@epicenter/browser';
import Type from 'typebox';

export async function phrasebook() {
	const library = await connect();
	const words = await local.document('words');
	const name: string = words.name;
	words.encodedSize();
	await local.documents();
	await library.documents();
	try {
		await sync(words, library);
	} catch (error) {
		if (!(error instanceof ConfirmationRequired)) throw error;
		if (!confirm('Combine with this account?')) return;
		await error.approve();
		await sync(words, library);
	}
	await pull(words, library);
	// @ts-expect-error Immutable name.
	words.name = 'renamed';
	// @ts-expect-error The account cannot create a remote document handle.
	library.document(name);
	// @ts-expect-error A handle cannot select a database.
	await local.document({ address: 'https://example.com', exchange() {} });
	// @ts-expect-error A URL is not an editor address.
	words.address;
	const other = await local.document('other');
	await words.set('water', { fields: { language: 'en' }, body: 'Water' });
	try {
		await words.set('water', { fields: { language: undefined } });
	} catch (cause) {
		if (!(cause instanceof DocumentError)) throw cause;
		if (cause.detail.name === 'FilenameConflict')
			cause.detail.key.toUpperCase();
		// @ts-expect-error Storage failures have no record key.
		if (cause.detail.name === 'StorageFailed') cause.detail.key;
	}
	words.node('water')?.insert(5, '!');
	// @ts-expect-error Rich content cannot be serialized as Markdown text.
	words.node('water')?.insert(0, ['embed']);
	await words.committed();
	const notes = library.records('notes');
	const written = await notes.write('water', {
		base: await notes.get('water'),
		next: '',
	});
	if (!written.ok) written.current?.trim();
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

	const ai = await library.intelligence();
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
	if (result.error) {
		result.error.reason.toUpperCase();
		result.error.name satisfies string;
	} else {
		result.data.written.toUpperCase();
		// @ts-expect-error Only the checked fields are available.
		result.data.meaning;
	}
	// @ts-expect-error Some providers only support text.
	await ai.transcribe(new ArrayBuffer(6400));
	await (await ai.reconnect()).text(question);

	const standalone = await intelligence();
	// @ts-expect-error An intelligence-only app has no documents.
	standalone.document('words');
	const renewed = await library.reconnect();
	await renewed.documents();
	renewed.disconnect();
	await local.removeDocument(name);
	// @ts-expect-error A renewed library must still reject unknown operations.
	renewed.openImaginaryCollection();
	new URL(library.accountURL);
	// @ts-expect-error Ask for a model through the named method.
	await connect({ access: 'intelligence' });
	// @ts-expect-error Renewal never changes permissions.
	await library.reconnect({ access: 'intelligence' });
}
import { local as worker, type Sqlite } from '@epicenter/browser/worker';
export async function buildIndex() {
	const index = await worker.sqlite('tasks');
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
	const doc = await local.document('tasks');
	const exchange = async (input: { stateVector: string; update?: string }) => {
		if (!input.update)
			return { data: null, error: { name: 'Offline', message: 'Offline' } };
		return {
			data: { stateVector: input.stateVector, update: input.update },
			error: null,
		};
	};
	const account = await connect();
	// @ts-expect-error The first argument must be an editable local document.
	await sync(account, exchange);
	await sync(doc, exchange);
	await sync(doc, await local.document('other'));
	// @ts-expect-error Markdown files do not implement document exchange.
	await sync(doc, account.records('tasks'));
	// @ts-expect-error A remote reference has no local editor.
	account.entries();
}
