import { messageOf } from 'wellcrafted/error';
import { Ok, type Result } from 'wellcrafted/result';

import { documentHandle } from './document.js';
import { documentErrors, type OpenError } from './errors.js';
import { type Store, yjsHandle } from './replica.js';

export const validName = (name: unknown): name is string =>
	typeof name === 'string' && /^[a-z][a-z0-9-]{0,62}$/.test(name);

type Backing = Store & { close(): void | Promise<void> };

/** One store per name. Count reservations before awaiting so another caller
 * cannot close the last handle while this acquisition is still pending. */
export function documentPool(
	load: (name: string) => Promise<Backing>,
	busy?: (error: unknown) => boolean,
) {
	return handlePool(documentHandle, load, busy);
}
export function yjsPool(
	load: (name: string) => Promise<Backing>,
	busy?: (error: unknown) => boolean,
) {
	return handlePool(yjsHandle, load, busy);
}
function handlePool<H>(
	make: (name: string, store: Store, release: () => void | Promise<void>) => H,
	load: (name: string) => Promise<Backing>,
	busy?: (error: unknown) => boolean,
) {
	const records = new Map<
		string,
		{ opening: Promise<Backing>; owners: number }
	>();
	async function open(name: string): Promise<Result<H, OpenError>> {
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
			return Ok(make(name, store, release));
		} catch (cause) {
			if (records.get(name) === slot) records.delete(name);
			return busy?.(cause)
				? documentErrors.DocumentBusy(name)
				: documentErrors.OpenFailed(messageOf(cause));
		}
	}
	return {
		document(name: string) {
			return Object.freeze({ name, open: () => open(name) });
		},
		async remove(name: string) {
			const entry = records.get(name);
			records.delete(name);
			if (entry) await (await entry.opening).close();
		},
	};
}
