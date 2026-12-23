import * as Y from '@y/y';

import { documentValues } from './document.js';
import type { RemoteDocument } from './sync.js';
import { documentLimit, encodedLimit } from './limits.js';
import { fromBase64 } from 'lib0/buffer';
import { browserStore } from './storage.js';
import {
	type CloudError,
	errors,
	documents,
	isList,
	isRecord,
	isChange,
	requests,
} from './transport.js';

type Proposal = { base: string | null; next: string | null };
type ApplyResult = { ok: true } | { ok: false; current: string | null };

function checkName(name: string) {
	if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{0,62}$/.test(name))
		throw Error('Invalid storage name.');
}

// Headless clients may use memory. Pages and workers must persist or fail.
function store(address: string) {
	return typeof window !== 'undefined' || 'WorkerGlobalScope' in globalThis
		? browserStore('epicenter:' + address)
		: { doc: new Y.Doc(), storageFailed: false };
}

// Cache the editor by its durable address, never by a grant or callback.
// The same address reopens the original 0.7 IndexedDB store after reconnect.
const device = documents(async (address) =>
	documentValues(await store(address)),
);
function open(input: string | RemoteDocument): Promise<LocalDocument> {
	if (typeof input === 'string') {
		checkName(input);
		return device('/local/' + input);
	}
	if (
		!input?.address ||
		typeof input.address !== 'string' ||
		input.address.startsWith('/local/') ||
		typeof input.exchange !== 'function'
	)
		throw Error('Expected a remote document reference.');
	return device(input.address);
}
export const local = { document: open };

function failure(error: CloudError) {
	return Object.assign(new Error(error.message), error);
}

export function handles(
	path: string,
	send: (url: string, init: RequestInit) => Promise<Response>,
) {
	const call = requests(path, send);
	function document(name: string): RemoteDocument {
		checkName(name);
		return Object.freeze({
			address: path + name,
			limit: documentLimit,
			async exchange(input, { signal }) {
				if (
					input.update &&
					(input.update.length > encodedLimit ||
						fromBase64(input.update).length > documentLimit)
				)
					return errors.DocumentTooLarge();
				const result = await call(name, 'sync', input, isChange, { signal });
				if (
					result.data &&
					(result.data.update.length > encodedLimit ||
						result.data.stateVector.length > encodedLimit ||
						fromBase64(result.data.update).length > documentLimit)
				)
					return errors.DocumentTooLarge();
				return result;
			},
		} satisfies RemoteDocument);
	}
	function records(name: string) {
		checkName(name);
		return {
			async get(key: string) {
				const { data, error } = await call(
					name,
					'get',
					{ key },
					(row): row is { key: string; source: string } =>
						isRecord(row) && row.key === key,
				);
				if (error?.name === 'MissingRecord') return null;
				if (error) throw failure(error);
				return data.source;
			},
			async entries(): Promise<[string, string][]> {
				const { data, error } = await call(name, 'list', {}, isList);
				if (error) throw failure(error);
				return data.map(({ key, source }) => [key, source]);
			},
			async write(key: string, { base, next }: Proposal) {
				const { data, error } = await call(
					name,
					'write',
					{ key, base, next },
					(v): v is ApplyResult =>
						!!v &&
						typeof v === 'object' &&
						'ok' in v &&
						(v.ok === true ||
							(v.ok === false &&
								'current' in v &&
								(v.current === null || typeof v.current === 'string'))),
				);
				if (error) throw failure(error);
				return data;
			},
		};
	}
	return { records, document };
}

export type LocalDocument = Awaited<ReturnType<typeof device>>;
