import { SQLiteError } from 'bun:sqlite';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

import type {
	MarkdownHandle as BrowserHandle,
	SaveState,
} from '@epicenter/browser';
import {
	checkName,
	complete,
	documentErrors,
	documentHandle,
	documentPool,
	validName,
	yjsPool,
} from '@epicenter/browser/internal/document';
import { replaceFile } from '@epicenter/core';
import { stringify } from '@epicenter/core/markdown';
import * as Y from '@y/y';
import { messageOf } from 'wellcrafted/error';
import { Ok, type UnwrapOk } from 'wellcrafted/result';

import { type Connection, database, sql } from '../../browser/src/database.js';
import { bunLocal } from './sql.js';
import { openStored } from './storage.js';

function backing(store: Awaited<ReturnType<typeof openStored>>) {
	let closed = false;
	return {
		doc: store.doc,
		get storageFailed() {
			return closed || store.storageFailed;
		},
		retrySave: store.retrySave,
		onSaveStateChange(listener: (state: SaveState) => void) {
			return store.onStorageChange(() =>
				listener(
					store.storageFailed
						? { status: 'failed', error: documentErrors.StorageFailed().error }
						: { status: 'saved' },
				),
			);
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

export function createMemoryDocument(name: string) {
	checkName(name);
	return withExport(
		documentHandle(name, { doc: new Y.Doc(), storageFailed: false }),
	);
}

const busy = (cause: unknown) =>
	cause instanceof Error &&
	cause.cause instanceof SQLiteError &&
	cause.cause.code === 'SQLITE_BUSY';
/** Hosts can retain an existing SQLite path while sharing normal handle ownership. */
export function fileDocuments(pathFor: (name: string) => string) {
	const pool = documentPool(
		async (name) => backing(await openStored(pathFor(name))),
		busy,
	);
	return function document(name: string) {
		const ref = pool.document(name);
		return Object.freeze({
			name,
			async open() {
				const opened = await ref.open();
				return opened.error ? opened : Ok(withExport(opened.data));
			},
		});
	};
}

export function localFor(home: string) {
	const root = resolve(home, '.epicenter');
	const folder = join(root, 'documents/local');
	const document = fileDocuments((name) => join(folder, name + '.sqlite'));
	const rawFolder = join(root, 'documents/yjs');
	const raw = yjsPool(
		async (name) =>
			backing(await openStored(join(rawFolder, name + '.sqlite'), complete)),
		busy,
	);
	async function documents(format: 'markdown' | 'yjs' = 'yjs') {
		try {
			return Ok(
				readdirSync(format === 'yjs' ? rawFolder : folder, {
					withFileTypes: true,
				})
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
	const files = bunLocal(join(root, 'apps/local'));
	return {
		document: raw.document,
		markdown: document,
		documents,
		sqlite(name: string): ReturnType<typeof sql<Connection>> {
			return sql(() => database(files.sqlite(name)));
		},
	};
}
export const local = localFor(process.cwd());

export type MarkdownReference = ReturnType<typeof local.markdown>;
export type MarkdownHandle = UnwrapOk<
	Awaited<ReturnType<MarkdownReference['open']>>
>;
