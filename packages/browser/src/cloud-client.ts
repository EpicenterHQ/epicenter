import { fromBase64 } from 'lib0/buffer';
import { Err, Ok } from 'wellcrafted/result';

import { documentErrors } from './errors.js';
import { documentLimit, encodedLimit } from './limits.js';
import { validName } from './pool.js';
import { accountPeer } from './sync.js';
import {
	type CloudRecord,
	errors,
	isChange,
	isList,
	isRecord,
	requests,
} from './transport.js';

type Proposal = { base: string | null; next: string | null };
type ApplyResult = { ok: true } | { ok: false; current: string | null };

export function handles(
	send: (url: string, init: RequestInit) => Promise<Response>,
	lifetime = new AbortController().signal,
) {
	const call = requests(send);
	const account = accountPeer(lifetime, (name) => async (input, { signal }) => {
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
	});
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
	function records(name: string) {
		return {
			async get(key: string) {
				if (!validName(name)) return documentErrors.InvalidDocumentName();
				const { data, error } = await call(
					name,
					'get',
					{ key },
					(row): row is CloudRecord => isRecord(row) && row.key === key,
				);
				if (error?.name === 'MissingRecord') return Ok(null);
				if (error) return Err(error);
				return Ok(data.source);
			},
			async entries() {
				if (!validName(name)) return documentErrors.InvalidDocumentName();
				const { data, error } = await call(name, 'list', {}, isList);
				if (error) return Err(error);
				return Ok(
					data.map<[string, string]>(({ key, source }) => [key, source]),
				);
			},
			async write(key: string, { base, next }: Proposal) {
				if (!validName(name)) return documentErrors.InvalidDocumentName();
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
				if (error) return Err(error);
				return data.ok ? Ok(undefined) : errors.Conflict(data.current);
			},
		};
	}
	async function changes(after = 0, limit = 100) {
		return call(undefined, 'documents', { after, limit }, isPage);
	}
	return Object.assign(account, { records, documents, changes });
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
