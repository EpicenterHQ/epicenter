import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

import type { LocalDocument as Editor } from '@epicenter/browser';
import {
	documentValues,
	checkName,
	validName,
	type Store as EditorStore,
} from '@epicenter/browser/internal/document';
import { replaceFile } from '@epicenter/core';
import { stringify } from '@epicenter/core/markdown';
import * as Y from '@y/y';

import { bunLocal } from './sql.js';
import { openStored } from './storage.js';

type Store = Pick<
	Awaited<ReturnType<typeof openStored>>,
	'doc' | 'storageFailed' | 'close' | 'compactIfNeeded'
> &
	Pick<EditorStore, 'approval'>;
export type LocalDocument = Editor &
	Disposable & {
		close(): void;
		/** Export current values to Markdown. Existing files with the same keys are replaced. */
		materialize(folder: string): Promise<void>;
	};

function own(name: string, store: Store, forget?: () => void): LocalDocument {
	let closed = false;
	const editor = documentValues(name, {
		approval: store.approval,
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

export async function openLocalDocument(
	name: string,
	path: string,
	forget?: () => void,
) {
	checkName(name);
	return own(name, await openStored(path), forget);
}
export function createMemoryDocument(name: string) {
	checkName(name);
	return own(name, {
		doc: new Y.Doc(),
		storageFailed: false,
		close() {},
		compactIfNeeded() {},
	});
}

export function localFor(home: string) {
	const root = resolve(home, '.epicenter');
	const folder = join(root, 'documents/local');
	const pending = new Map<string, Promise<LocalDocument>>();
	async function documents() {
		try {
			return readdirSync(folder, { withFileTypes: true })
				.flatMap((entry) => {
					if (!entry.isFile() || !entry.name.endsWith('.sqlite')) return [];
					const name = entry.name.slice(0, -7);
					return validName(name) ? [name] : [];
				})
				.sort();
		} catch (error) {
			if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
				return [];
			throw error;
		}
	}
	async function document(name: string) {
		checkName(name);
		const current = pending.get(name);
		if (current) return current;
		const forget = () => pending.delete(name);
		const opened = openLocalDocument(
			name,
			join(folder, name + '.sqlite'),
			forget,
		);
		pending.set(name, opened);
		try {
			return await opened;
		} catch (error) {
			forget();
			throw error;
		}
	}
	return { document, documents, ...bunLocal(join(root, 'apps/local')) };
}
export const local = localFor(process.cwd());
