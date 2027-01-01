import { defineErrors } from 'wellcrafted/error';
import { Ok } from 'wellcrafted/result';

import { isPlainObject } from '../json.js';
import { validName } from './pool.js';
import { validKey } from './shape.js';
import { ConnectionRequired, errors } from './transport.js';

const inventory = Symbol('keys');
const invalid = defineErrors({
	InvalidBlobStoreName: () => ({ message: 'Invalid blob store name.' }),
	InvalidBlobId: () => ({ message: 'Invalid blob ID.' }),
});

/** Only explicit operations transfer bytes. Never retry an unconfirmed write. */
export function cloudBlobs(
	send: (path: string, init: RequestInit) => Promise<Response>,
	lifetime: AbortSignal,
) {
	return function blobs(name: string) {
		async function run<T>(
			method: 'GET' | 'PUT' | 'DELETE',
			id: string | typeof inventory,
			read: (response: Response) => Promise<T>,
			body?: Blob,
		) {
			if (!validName(name)) return invalid.InvalidBlobStoreName();
			if (id !== inventory && !validKey(id)) return invalid.InvalidBlobId();
			if (lifetime.aborted) return errors.Aborted();
			const path =
				'blobs/' +
				name +
				(id === inventory ? '' : '/' + encodeURIComponent(id));
			const failure = () =>
				method === 'GET'
					? errors.ReadFailed('Could not read blobs from this space.')
					: errors.Unconfirmed();
			try {
				const response = await send(path, {
					method,
					...(body && { body }),
					cache: 'no-store',
				});
				if (lifetime.aborted) return errors.Aborted();
				if (response.status === 403) return errors.AccessDenied();
				if ([400, 413, 415, 422, 429, 507].includes(response.status))
					return errors.Refused(response.status);
				if (
					response.status !== 200 &&
					!(method === 'GET' && id !== inventory && response.status === 404)
				)
					return failure();
				const value = await read(response);
				return lifetime.aborted ? errors.Aborted() : Ok(value);
			} catch (cause) {
				if (cause instanceof ConnectionRequired)
					return errors.NeedsConnection();
				return lifetime.aborted ? errors.Aborted() : failure();
			}
		}

		return {
			async put(id: string, blob: Blob) {
				if (!(blob instanceof Blob)) return errors.Refused('Expected a Blob.');
				return run(
					'PUT',
					id,
					async (response) => {
						const data: unknown = await response.json();
						if (!isPlainObject(data) || data.stored !== true)
							throw Error('Missing storage receipt.');
					},
					blob,
				);
			},
			get(id: string) {
				return run<Blob | null>('GET', id, async (response) => {
					if (response.status === 404) {
						const data: unknown = await response.json();
						if (isPlainObject(data) && data.code === 'missing_blob')
							return null;
						throw Error('Unknown blob endpoint.');
					}
					const bytes = await response.blob();
					const type = response.headers.get('x-blob-type');
					if (type === null) throw Error('Missing blob type.');
					return bytes.slice(0, bytes.size, type);
				});
			},
			delete(id: string) {
				return run('DELETE', id, async (response) => {
					const data: unknown = await response.json();
					if (!isPlainObject(data) || typeof data.deleted !== 'boolean')
						throw Error('Missing deletion receipt.');
					return data.deleted;
				});
			},
			keys() {
				return run('GET', inventory, async (response) => {
					const data: unknown = await response.json();
					if (
						!isPlainObject(data) ||
						!Array.isArray(data.keys) ||
						!data.keys.every(validKey)
					)
						throw Error('Invalid blob inventory.');
					return data.keys as string[];
				});
			},
		};
	};
}
