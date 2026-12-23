import * as Y from '@y/y';

import { connectedValues, documentValues } from './document.js';
import { browserStore } from './storage.js';
import {
	type CloudError,
	documents,
	isList,
	isRecord,
	isState,
	requests,
} from './transport.js';

type Proposal = { base: string | null; next: string | null };
type ApplyResult = { ok: true } | { ok: false; current: string | null };

function checkName(name: string) {
	if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{0,62}$/.test(name))
		throw Error('Invalid storage name.');
}

/** The live plain-text operations supported by a Markdown body. */
type TextNode = {
	readonly length: number;
	insert(index: number, text: string): void;
	delete(index: number, length?: number): void;
};

// The public editor binds plain text. Hosts also need the native node.
type Editor<T> = Omit<T, 'node'> & { node(key: string): TextNode | undefined };

// Headless clients may use memory. Pages and workers must persist or fail.
function store(address: string) {
	return typeof window !== 'undefined' || 'WorkerGlobalScope' in globalThis
		? browserStore('epicenter:' + address)
		: { doc: new Y.Doc(), storageFailed: false };
}

export const local = {
	document: documents<Editor<ReturnType<typeof documentValues>>>(
		async (name) => {
			checkName(name);
			return documentValues(await store('/local/' + name));
		},
	),
};

function failure(error: CloudError) {
	return Object.assign(new Error(error.message), error);
}

export function handles(
	path: string,
	send: (url: string, init: RequestInit) => Promise<Response>,
) {
	const call = requests(path, send);
	const document = documents<Editor<ReturnType<typeof connectedValues>>>(
		async (name) => {
			checkName(name);
			return connectedValues(
				await store(path + name),
				async (input, signal) => {
					const { data, error } = await call(name, 'sync', input, isState, {
						signal,
					});
					if (error) throw failure(error);
					return data.state;
				},
			);
		},
	);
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

export type LocalDocument = Awaited<ReturnType<typeof local.document>>;
export type DocumentHandle = Awaited<
	ReturnType<ReturnType<typeof handles>['document']>
>;
