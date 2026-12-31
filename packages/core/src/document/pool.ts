import { messageOf } from 'wellcrafted/error';
import { Ok, type Result } from 'wellcrafted/result';

import { recordValidator } from '../record-fields.js';
import { documentErrors, type OpenError } from './errors.js';
import type { DocumentReference, DocumentSchema } from './local.js';
import { type Lenses, type Store, yjsHandle } from './replica.js';

export const validName = (name: unknown): name is string =>
	typeof name === 'string' && /^[a-z][a-z0-9-]{0,62}$/.test(name);

type Backing = Store & { close(): void | Promise<void> };

/** One store per name. Count reservations before awaiting so another caller
 * cannot close the last handle while this acquisition is still pending. */
export function yjsPool(
	load: (name: string) => Promise<Backing>,
	busy?: (error: unknown) => boolean,
) {
	const records = new Map<
		string,
		{ opening: Promise<Backing>; owners: number }
	>();
	async function open(
		name: string,
		lenses: Lenses,
	): Promise<Result<ReturnType<typeof yjsHandle>, OpenError>> {
		if (!validName(name)) return documentErrors.InvalidDocumentName();
		let entry = records.get(name);
		if (!entry) {
			const opening = load(name);
			entry = { opening, owners: 0 };
			records.set(name, entry);
		}
		const slot = entry;
		slot.owners++;
		try {
			const store = await slot.opening;
			const release = () => {
				if (--slot.owners === 0 && records.get(name) === slot) {
					records.delete(name);
					return store.close();
				}
			};
			if (records.get(name) !== slot || store.doc.isDestroyed)
				throw Error('Document closed.');
			if (store.storageFailed) {
				await release();
				return documentErrors.StorageFailed();
			}
			return Ok(yjsHandle(name, store, release, lenses));
		} catch (cause) {
			if (records.get(name) === slot) records.delete(name);
			return busy?.(cause)
				? documentErrors.DocumentBusy(name)
				: documentErrors.OpenFailed(messageOf(cause));
		}
	}
	// Lenses belong to this reader, never to the shared backing store.
	function document(name: string): DocumentReference;
	function document<S extends DocumentSchema>(
		name: string,
		schema: S,
	): DocumentReference<S>;
	function document(
		name: string,
		schema: DocumentSchema = {},
	): DocumentReference {
		const lenses = Object.entries(schema).map(([key, fields]) => ({
			key,
			declared: new Set(Object.keys(fields)),
			check: recordValidator(fields),
		}));
		return Object.freeze({ name, open: () => open(name, lenses) });
	}
	return {
		document,
		async remove(name: string) {
			const entry = records.get(name);
			records.delete(name);
			if (entry) await (await entry.opening).close();
		},
	};
}
