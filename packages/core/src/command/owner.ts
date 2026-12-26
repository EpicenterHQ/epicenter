import { Err, Ok, type Result } from 'wellcrafted/result';

import {
	ActionError,
	type Answer,
	type NotStarted,
	type Unreachable,
} from '../answer.js';
import { validRecordKey } from '../cloud-http.js';
import { isPlainObject } from '../json.js';
import { isName } from '../name.js';

// One error union keeps Result helpers like unwrap() inferable across both readers.
type ReadError =
	| NotStarted
	| Unreachable
	| { name: 'NeedsConnection'; message: string }
	| { name: 'AccessDenied'; message: string }
	| { name: 'Refused'; status: number; message: string };

const invalid = (): Err<ReadError> =>
	ActionError.NotStarted({
		message: 'Expected valid resource names and, for owner reads, an app ID.',
	});
const count = (n: unknown): n is number =>
	typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const name = (s: unknown): s is string => isName(s) && s.length <= 63;
function appId(s: unknown): s is string {
	return (
		typeof s === 'string' &&
		s.length <= 320 &&
		/^(app|site|origin):.+$/.test(s) &&
		!/[\p{Cc}\p{Cs}]/u.test(s)
	);
}
function isApp(
	row: unknown,
): row is { app: string; records: number; documents: number } {
	return (
		isPlainObject(row) &&
		appId(row.app) &&
		count(row.records) &&
		count(row.documents)
	);
}
function isCollection(
	row: unknown,
): row is { collection: string; kind: 'records' | 'document' } {
	return (
		isPlainObject(row) &&
		name(row.collection) &&
		(row.kind === 'document' || row.kind === 'records')
	);
}
function isRecord(row: unknown): row is { key: string; source: string } {
	return (
		isPlainObject(row) &&
		validRecordKey(row.key) &&
		typeof row.source === 'string'
	);
}

type Get = (path: string) => Promise<Response>;

// Both endpoints return the same record and document formats. Only the
// owner route accepts an explicit app, taken from the library inventory.
function reader(get: Get, reconnect: string) {
	return async function read<T>(
		path: string,
		decode: (body: Record<string, unknown>) => T | undefined,
	): Promise<Result<T, ReadError>> {
		try {
			const res = await get(path);
			if (res.status === 401)
				return Err({ name: 'NeedsConnection' as const, message: reconnect });
			if (res.status === 403)
				return Err({
					name: 'AccessDenied' as const,
					message: 'Cloud access denied.',
				});
			if (!res.ok)
				return Err({
					name: 'Refused' as const,
					status: res.status,
					message: 'Cloud refused the read.',
				});
			const body: unknown = await res.json();
			const value = isPlainObject(body) ? decode(body) : undefined;
			if (value !== undefined) return Ok(value);
		} catch {}
		return ActionError.Unreachable({
			message: 'Could not verify the Cloud response.',
		});
	};
}

export function ownerReads(origin: string, token: string, expires: number) {
	const read = reader(async (path) => {
		if (Date.now() / 1000 >= expires)
			return new Response(null, { status: 401 });
		return fetch(origin + '/v1/apps' + path, {
			headers: { authorization: 'Bearer ' + token },
			redirect: 'error',
			signal: AbortSignal.timeout(30000),
		});
	}, 'Run epicenter login --owner again.');
	return {
		apps: () =>
			read('', (b) =>
				Array.isArray(b.apps) && b.apps.every(isApp) ? b.apps : undefined,
			),
		async collections(app: string) {
			if (!appId(app)) return invalid();
			return appReads(read, app).collections();
		},
		async records(app: string, collection: string, cursor?: string) {
			if (!appId(app)) return invalid();
			return appReads(read, app).records(collection, cursor);
		},
		async record(app: string, collection: string, key: string) {
			if (!appId(app)) return invalid();
			return appReads(read, app).record(collection, key);
		},
		async document(app: string, document: string) {
			if (!appId(app)) return invalid();
			return appReads(read, app).document(document);
		},
	};
}

export function siteReads(get: Get) {
	return appReads(reader(get, 'Sign in again for this destination.'), null);
}

function appReads(read: ReturnType<typeof reader>, app: string | null) {
	const prefix = app === null ? '' : '/' + encodeURIComponent(app) + '/';
	return {
		async collections() {
			return read(prefix + 'collections', (b) =>
				(app === null ? appId(b.app) : b.app === app) &&
				Array.isArray(b.collections) &&
				b.collections.every(isCollection)
					? b.collections
					: undefined,
			);
		},
		async records(collection: string, cursor?: string) {
			if (
				!name(collection) ||
				(cursor !== undefined && !validRecordKey(cursor))
			)
				return invalid();
			const query = cursor ? '?cursor=' + encodeURIComponent(cursor) : '';
			return read(prefix + 'records/' + collection + query, (b) => {
				if (
					!Array.isArray(b.records) ||
					!b.records.every(isRecord) ||
					!(b.nextCursor === null || validRecordKey(b.nextCursor))
				)
					return;
				return { records: b.records, nextCursor: b.nextCursor };
			});
		},
		async record(collection: string, key: string) {
			if (!name(collection) || !validRecordKey(key)) return invalid();
			return read(
				prefix + 'records/' + collection + '/' + encodeURIComponent(key),
				(b) => (isRecord(b) && b.key === key ? b : undefined),
			);
		},
		async document(document: string) {
			if (!name(document)) return invalid();
			return read(prefix + 'documents/' + document, (b) => {
				if (
					b.name !== document ||
					b.format !== 'yjs' ||
					!count(b.generation) ||
					!b.generation ||
					typeof b.state !== 'string' ||
					!b.state ||
					Buffer.from(b.state, 'base64').toString('base64') !== b.state
				)
					return;
				return {
					name: document,
					format: 'yjs' as const,
					generation: b.generation,
					state: b.state,
				};
			});
		},
	};
}

export async function ownerCommand(
	owner: ReturnType<typeof ownerReads>,
	args: string[],
): Promise<Answer> {
	const [action, app, collection, key] = args;
	if (!action) return Ok({ actions: Object.keys(owner) });
	if (action === 'apps' && args.length === 1) return owner.apps();
	if (action === 'collections' && args.length === 2)
		return owner.collections(app!);
	if (action === 'records' && (args.length === 3 || args.length === 4))
		return owner.records(app!, collection!, key);
	if (action === 'record' && args.length === 4)
		return owner.record(app!, collection!, key!);
	if (action === 'document' && args.length === 3)
		return owner.document(app!, collection!);
	return ActionError.NotStarted({
		message:
			'Use apps, collections <app>, records <app> <collection> [cursor], record <app> <collection> <key> or document <app> <name>.',
	});
}
