import { SQLiteError } from 'bun:sqlite';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
	checkName,
	documentErrors,
	documentValues,
	validName,
} from '@epicenter/browser/internal/document';
import { replaceFile } from '@epicenter/core';
import { stringify } from '@epicenter/core/markdown';
import * as Y from '@y/y';
import { messageOf } from 'wellcrafted/error';
import { Ok } from 'wellcrafted/result';

import { type Connection, database, sql } from '../../browser/src/database.js';
import { bunLocal } from './sql.js';
import { openStored } from './storage.js';

type Store = Pick<
	Awaited<ReturnType<typeof openStored>>,
	'doc' | 'storageFailed' | 'close' | 'compactIfNeeded'
>;

function own(name: string, store: Store, forget?: () => void) {
	let closed = false;
	const editor = documentValues(name, {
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
		/** Export current values to Markdown. Existing files with the same keys are replaced. */
		async materialize(folder: string) {
			const saved = await editor.committed();
			if (saved.error) return saved;
			try {
				for (const [key, value] of editor.entries())
					replaceFile(join(folder, key + '.md'), stringify(value));
				return Ok(undefined);
			} catch (cause) {
				return documentErrors.ExportFailed(messageOf(cause));
			}
		},
		close,
		[Symbol.dispose]: close,
	});
}

export type LocalDocument = Awaited<ReturnType<typeof openLocalDocument>>;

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
	async function document(name: string) {
		if (!validName(name)) return documentErrors.InvalidDocumentName();
		let opened = pending.get(name);
		if (!opened) {
			opened = openLocalDocument(name, join(folder, name + '.sqlite'), () =>
				pending.delete(name),
			);
			pending.set(name, opened);
		}
		try {
			return Ok(await opened);
		} catch (cause) {
			if (pending.get(name) === opened) pending.delete(name);
			if (
				cause instanceof Error &&
				cause.cause instanceof SQLiteError &&
				cause.cause.code === 'SQLITE_BUSY'
			)
				return documentErrors.StorageBusy(cause.message);
			return documentErrors.OpenFailed(messageOf(cause));
		}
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
