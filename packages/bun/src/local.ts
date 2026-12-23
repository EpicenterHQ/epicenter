import { join, resolve } from 'node:path';

import type {
	LocalDocument as Editor,
	RemoteDocument,
} from '@epicenter/browser';
import { documentValues } from '@epicenter/browser/internal/document';
import { replaceFile } from '@epicenter/core';
import { stringify } from '@epicenter/core/markdown';
import * as Y from '@y/y';

import { checkName } from './remote.js';
import { bunLocal } from './sql.js';
import { openStored } from './storage.js';

type Store = Pick<
	Awaited<ReturnType<typeof openStored>>,
	'doc' | 'storageFailed' | 'close' | 'compactIfNeeded'
>;
export type LocalDocument = Editor &
	Disposable & {
		close(): void;
		/** Export current values to Markdown. Existing files with the same keys are replaced. */
		materialize(folder: string): Promise<void>;
	};

function own(store: Store, forget?: () => void): LocalDocument {
	let closed = false;
	const editor = documentValues({
		doc: store.doc,
		get storageFailed() {
			return closed || store.storageFailed;
		},
		async committed() {
			store.compactIfNeeded();
		},
	});
	function close() {
		if (closed) return;
		closed = true;
		try {
			store.close();
		} finally {
			store.doc.destroy();
			forget?.();
		}
	}
	// The shared exchange engine keys editors by identity.
	return Object.assign(editor, {
		async materialize(folder: string) {
			await editor.committed();
			for (const [key, value] of editor.entries())
				replaceFile(join(folder, key + '.md'), stringify(value));
		},
		close,
		[Symbol.dispose]: close,
	});
}

export async function openLocalDocument(path: string, forget?: () => void) {
	return own(await openStored(path), forget);
}
export function createMemoryDocument() {
	return own({
		doc: new Y.Doc(),
		storageFailed: false,
		close() {},
		compactIfNeeded() {},
	});
}

function pathFor(input: string | RemoteDocument) {
	if (typeof input === 'string') {
		checkName(input);
		return join('local', input + '.sqlite');
	}
	if (
		!input ||
		typeof input.address !== 'string' ||
		!input.address ||
		input.address.startsWith('/local/') ||
		typeof input.exchange !== 'function'
	)
		throw Error('Expected a remote document reference.');
	// Read grants never open an unsent edit under the same account and site.
	if ('access' in input && input.access === 'read') return null;
	// Keep the original script location distinct from the permanent Studio replica.
	const cloud =
		/^https:\/\/auth\.epicenter\.so\/spaces\/(app-[a-f0-9]{32})\/([a-z][a-z0-9-]{0,62})$/.exec(
			input.address,
		);
	if (cloud) return join('scripts', cloud[1]!, cloud[2]! + '.sqlite');
	// Never interpret a custom transport address as a path.
	return join(
		'remotes',
		new Bun.CryptoHasher('sha256').update(input.address).digest('hex') +
			'.sqlite',
	);
}

export function localFor(home: string) {
	const root = resolve(home, '.epicenter');
	const pending = new Map<string, Promise<LocalDocument>>();
	async function document(input: string | RemoteDocument) {
		const path = pathFor(input);
		if (path === null) {
			// Pull can apply remote updates. No writable text node or local edit may
			// escape through a snapshot that cannot be saved.
			const refuse = (): never => {
				throw Error(
					'Read-only snapshot. Sign in with edit access to save changes.',
				);
			};
			return Object.assign(createMemoryDocument(), {
				node: refuse,
				set: async () => refuse(),
				delete: async () => refuse(),
			});
		}
		const current = pending.get(path);
		if (current) return current;
		const forget = () => pending.delete(path);
		const opened = openLocalDocument(join(root, 'documents', path), forget);
		pending.set(path, opened);
		try {
			return await opened;
		} catch (error) {
			forget();
			throw error;
		}
	}
	return { document, ...bunLocal(join(root, 'apps/local')) };
}
export const local = localFor(process.cwd());
