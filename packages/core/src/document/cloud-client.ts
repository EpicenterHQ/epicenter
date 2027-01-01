import { fromBase64 } from 'lib0/buffer';
import { Err, Ok } from 'wellcrafted/result';

import { type Collection, collection } from '../collection.js';
import type { Fields } from '../field.js';
import { recordValidator, type RecordValues } from '../record-fields.js';
import type { ApplyResult } from '../record-store.js';
import { cloudBlobs } from './cloud-blobs.js';
import { documentErrors } from './errors.js';
import { documentLimit, encodedLimit } from './limits.js';
import type { Destination } from './local.js';
import { validName } from './pool.js';
import { accountPeer } from './sync.js';
import {
	type CloudRecord,
	errors,
	isChange,
	isList,
	isRecord,
	operations,
	requests,
} from './transport.js';

export function remoteRecords(
	dispatch: Parameters<typeof operations>[0],
	signal: AbortSignal,
) {
	return recordCollections(operations(dispatch), signal);
}

function recordCollections(
	call: ReturnType<typeof requests>,
	signal: AbortSignal,
) {
	function records(name: string): Collection;
	function records<const F extends Fields>(
		name: string,
		fields: F,
	): Collection<RecordValues<F>>;
	function records(name: string, fields?: Fields) {
		function checkName() {
			if (!validName(name)) throw documentErrors.InvalidDocumentName().error;
		}
		return collection(
			{
				async get(key: string) {
					checkName();
					const { data, error } = await call(
						name,
						'get',
						{ key },
						(row): row is CloudRecord => isRecord(row) && row.key === key,
						{ signal },
					);
					if (error?.name === 'MissingRecord') return null;
					if (error) throw error;
					return data.source;
				},
				async entries() {
					checkName();
					const { data, error } = await call(name, 'list', {}, isList, {
						signal,
					});
					if (error) throw error;
					return data.map<[string, string]>(({ key, source }) => [key, source]);
				},
				async apply(key, { base, next }) {
					checkName();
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
						{ signal },
					);
					if (error) throw error;
					return data;
				},
			},
			fields === undefined ? undefined : recordValidator(fields),
		);
	}
	return records;
}

type Removal = { deleted: boolean; generation: number };
function isRemoval(value: unknown): value is Removal {
	return (
		!!value &&
		typeof value === 'object' &&
		'deleted' in value &&
		typeof value.deleted === 'boolean' &&
		'generation' in value &&
		typeof value.generation === 'number' &&
		Number.isSafeInteger(value.generation) &&
		value.generation > 0
	);
}

function documentRemover(
	call: ReturnType<typeof requests>,
	signal: AbortSignal,
) {
	/** Reset this account's Cloud document. Local replicas are untouched. */
	return async function removeDocument(name: string) {
		if (!validName(name)) return documentErrors.InvalidDocumentName();
		return call(name, 'remove-document', {}, isRemoval, { signal });
	};
}

export function remoteRemoval(
	send: (name: string, signal: AbortSignal) => Promise<Response>,
	signal: AbortSignal,
) {
	return documentRemover(
		operations((_, { collection }) => send(collection as string, signal)),
		signal,
	);
}

export function handles(
	send: (url: string, init: RequestInit) => Promise<Response>,
	lifetime = new AbortController().signal,
	destination?: Destination,
) {
	const call = requests(send);
	const account = accountPeer(
		lifetime,
		(name) =>
			async (input, { signal }) => {
				if (
					input.update &&
					(input.update.length > encodedLimit ||
						fromBase64(input.update).length > documentLimit)
				)
					return errors.DocumentTooLarge();
				const result = await call(name, 'sync', input, isChange, { signal });
				if (
					result.error?.name === 'MissingRecord' ||
					result.error?.name === 'Unconfirmed'
				)
					return errors.SyncFailed();
				if (result.error) return Err(result.error);
				if (
					result.data &&
					(result.data.update.length > encodedLimit ||
						result.data.stateVector.length > encodedLimit ||
						fromBase64(result.data.update).length > documentLimit)
				)
					return errors.DocumentTooLarge();
				return result;
			},
		false,
		destination,
	);
	async function documents() {
		const { data, error } = await call(
			undefined,
			'collections',
			{},
			isInventory,
		);
		if (error) return Err(error);
		return Ok(documentNames(data));
	}
	const records = recordCollections(call, lifetime);
	async function changes(after = 0, limit = 100) {
		return call(undefined, 'documents', { after, limit }, isPage);
	}
	return Object.assign(account, {
		blobs: cloudBlobs(send, lifetime),
		records,
		documents,
		changes,
		removeDocument: documentRemover(call, lifetime),
	});
}
type Item = { collection: string; kind: 'document' | 'records' };
export function isInventory(value: unknown): value is Item[] {
	return (
		Array.isArray(value) &&
		value.every((row) => {
			if (!row || (row.kind !== 'records' && row.kind !== 'document'))
				return false;
			return validName(row.collection);
		})
	);
}

export function documentNames(items: Item[]) {
	return items
		.filter((item) => item.kind === 'document')
		.map((item) => item.collection)
		.sort();
}

export type DocumentPage = {
	cursor: number;
	hasMore: boolean;
	documents: {
		name: string;
		revision: number;
		generation: number;
		bytes: number;
		deleted: boolean;
		format?: 'yjs';
	}[];
};
export function isPage(value: unknown): value is DocumentPage {
	const page = value as Partial<DocumentPage> | null;
	return (
		Number.isSafeInteger(page?.cursor) &&
		typeof page?.hasMore === 'boolean' &&
		Array.isArray(page.documents) &&
		page.documents.every(
			(row) =>
				row &&
				validName(row.name) &&
				Number.isSafeInteger(row.revision) &&
				row.revision > 0 &&
				Number.isSafeInteger(row.generation) &&
				row.generation > 0 &&
				Number.isSafeInteger(row.bytes) &&
				row.bytes >= 0 &&
				(row.format === undefined || row.format === 'yjs') &&
				typeof row.deleted === 'boolean',
		)
	);
}
