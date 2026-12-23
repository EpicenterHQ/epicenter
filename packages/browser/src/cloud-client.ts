import { fromBase64 } from 'lib0/buffer';

import { accountPeer } from './account-sync.js';
import { documentLimit, encodedLimit } from './limits.js';
import { checkName, validName } from './local.js';
import {
	type CloudError,
	errors,
	isChange,
	isList,
	isRecord,
	requests,
} from './transport.js';

type Proposal = { base: string | null; next: string | null };
type ApplyResult = { ok: true } | { ok: false; current: string | null };

function failure(error: CloudError) {
	return Object.assign(new Error(error.message), error);
}

export function handles(
	destination: string,
	send: (url: string, init: RequestInit) => Promise<Response>,
	lifetime = new AbortController().signal,
) {
	const call = requests(send);
	const account = accountPeer(
		destination,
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
					result.data &&
					(result.data.update.length > encodedLimit ||
						result.data.stateVector.length > encodedLimit ||
						fromBase64(result.data.update).length > documentLimit)
				)
					return errors.DocumentTooLarge();
				return result;
			},
	);
	async function documents() {
		const { data, error } = await call(
			undefined,
			'collections',
			{},
			isInventory,
		);
		if (error) throw failure(error);
		return documentNames(data);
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
	return Object.assign(account, { records, documents });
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
