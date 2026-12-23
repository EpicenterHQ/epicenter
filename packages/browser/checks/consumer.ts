import {
	connect,
	intelligence,
	local,
	pull,
	resume,
	sync,
} from '@epicenter/browser';
// Compile this consumer against the public SDK. Never open an approval window in a type check.
import Type from 'typebox';

export async function phrasebook() {
	const library = await connect();
	const remote = library.document('words');
	const words = await local.document(remote);
	await sync(words, remote);
	await pull(words, remote);
	const guest = await local.document('words');
	await words.set('water', { fields: { language: 'en' }, body: 'Water' });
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
	words.import(guest);
	// @ts-expect-error Document methods operate directly on Markdown.
	words.rows;
	// @ts-expect-error A guest library has no destination.
	guest.sync();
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
	if (!result.error) {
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
	for (const renewed of [
		await library.reconnect(),
		await resume(library.id).reconnect(),
	]) {
		await renewed.document('words');
		// @ts-expect-error A renewed library must still reject unknown operations.
		renewed.openImaginaryCollection();
	}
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
	await sync(account.document('tasks'), exchange);
	await sync(doc, exchange);
	await sync(doc, await local.document('other'));
	// @ts-expect-error Markdown files do not implement document exchange.
	await sync(doc, account.records('tasks'));
	// @ts-expect-error A remote reference has no local editor.
	account.document('tasks').entries();
}
