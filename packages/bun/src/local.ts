import { SQLiteError } from 'bun:sqlite';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

import type {
	DocumentHandle as BrowserHandle,
	SaveState,
} from '@epicenter/browser';
import {
	checkName,
	documentErrors,
	documentPool,
	documentValues,
	validName,
} from '@epicenter/browser/internal/document';
import { replaceFile } from '@epicenter/core';
import { stringify } from '@epicenter/core/markdown';
import * as Y from '@y/y';
import { messageOf } from 'wellcrafted/error';
import { Ok, type UnwrapOk } from 'wellcrafted/result';

import { type Connection, database, sql } from '../../browser/src/database.js';
import { bunLocal } from './sql.js';
import { openStored } from './storage.js';

type Store = Pick<
	Awaited<ReturnType<typeof openStored>>,
	'doc' | 'failed' | 'storageFailed' | 'close' | 'compactIfNeeded'
>;

function backing(store: Store, forget?: () => void) {
	let closed = false;
	return {
		doc: store.doc,
		get storageFailed() {
			return closed || store.storageFailed;
		},
		onSaveStateChange(listener: (state: SaveState) => void) {
			const notify = () =>
				listener({
					status: 'failed',
					error: documentErrors.StorageFailed().error,
				});
			store.failed.addEventListener('abort', notify, { once: true });
			return () => store.failed.removeEventListener('abort', notify);
		},
		async committed() {
			store.compactIfNeeded();
		},
		close() {
			if (closed) return;
			closed = true;
			try {
				store.close();
			} finally {
				store.doc.destroy();
				forget?.();
			}
		},
	};
}

function withExport<T extends Pick<BrowserHandle, 'whenSaved' | 'entries'>>(
	editor: T,
) {
	return Object.assign(editor, {
		async materialize(folder: string) {
			const saved = await editor.whenSaved();
			if (saved.error) return saved;
			try {
				for (const [key, value] of editor.entries())
					replaceFile(join(folder, key + '.md'), stringify(value));
				return Ok(undefined);
			} catch (cause) {
				return documentErrors.ExportFailed(messageOf(cause));
			}
		},
	});
}

function own(name: string, store: Store, forget?: () => void) {
	const source = backing(store, forget);
	return Object.assign(withExport(documentValues(name, source)), {
		close: source.close,
		[Symbol.dispose]: source.close,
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
		failed: new AbortController().signal,
		storageFailed: false,
		close() {},
		compactIfNeeded() {},
	});
}

export function localFor(home: string) {
	const root = resolve(home, '.epicenter');
	const folder = join(root, 'documents/local');
	const pool = documentPool(
		async (name) => backing(await openStored(join(folder, name + '.sqlite'))),
		(cause) =>
			cause instanceof Error &&
			cause.cause instanceof SQLiteError &&
			cause.cause.code === 'SQLITE_BUSY',
	);
	async function documents() {
		try {
			return Ok(
				readdirSync(folder, { withFileTypes: true })
					.flatMap((entry) => {
						if (!entry.isFile() || !entry.name.endsWith('.sqlite')) return [];
						const name = entry.name.slice(0, -7);
						return validName(name) ? [name] : [];
					})
					.sort(),
			);
		} catch (error) {
			if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
				return Ok([] as string[]);
			return documentErrors.DiscoveryUnavailable();
		}
	}
	function document(name: string) {
		const ref = pool.document(name);
		return Object.freeze({
			name,
			async open() {
				const opened = await ref.open();
				return opened.error ? opened : Ok(withExport(opened.data));
			},
		});
	}
	const files = bunLocal(join(root, 'apps/local'));
	return {
		document,
		documents,
		sqlite(name: string): ReturnType<typeof sql<Connection>> {
			return sql(() => database(files.sqlite(name)));
		},
	};
}
export const local = localFor(process.cwd());

export type DocumentReference = ReturnType<typeof local.document>;
export type DocumentHandle = UnwrapOk<
	Awaited<ReturnType<DocumentReference['open']>>
>;
