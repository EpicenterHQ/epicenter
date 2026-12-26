import { Err, Ok } from 'wellcrafted/result';

import { ActionError, type Answer } from '../answer.js';
import { validRecordKey } from '../cloud-http.js';
import { isPlainObject } from '../json.js';
import { isName } from '../name.js';

const invalid = () =>
	ActionError.NotStarted({
		message: 'Expected an app ID and valid resource names.',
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

export function ownerReads(origin: string, token: string, expires: number) {
	async function read<T>(
		path: string,
		decode: (body: Record<string, unknown>) => T | undefined,
	) {
		const expired = () =>
			Err({
				name: 'NeedsConnection' as const,
				message: 'Run epicenter login --owner again.',
			});
		if (Date.now() / 1000 >= expires) return expired();
		try {
			const res = await fetch(origin + '/v1/apps' + path, {
				headers: { authorization: 'Bearer ' + token },
				redirect: 'error',
				signal: AbortSignal.timeout(30000),
			});
			if (res.status === 401) return expired();
			if (res.status === 403)
				return Err({
					name: 'AccessDenied' as const,
					message: 'Owner access denied.',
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
	}
	const prefix = (app: string) => '/' + encodeURIComponent(app);
	return {
		apps: () =>
			read('', (b) =>
				Array.isArray(b.apps) && b.apps.every(isApp) ? b.apps : undefined,
			),
		async collections(app: string) {
			if (!appId(app)) return invalid();
			return read(prefix(app) + '/collections', (b) =>
				b.app === app &&
				Array.isArray(b.collections) &&
				b.collections.every(isCollection)
					? b.collections
					: undefined,
			);
		},
		async records(app: string, collection: string, cursor?: string) {
			if (
				!appId(app) ||
				!name(collection) ||
				(cursor !== undefined && !validRecordKey(cursor))
			)
				return invalid();
			const query = cursor ? '?cursor=' + encodeURIComponent(cursor) : '';
			return read(prefix(app) + '/records/' + collection + query, (b) => {
				if (
					!Array.isArray(b.records) ||
					!b.records.every(isRecord) ||
					!(b.nextCursor === null || validRecordKey(b.nextCursor))
				)
					return;
				return { records: b.records, nextCursor: b.nextCursor };
			});
		},
		async record(app: string, collection: string, key: string) {
			if (!appId(app) || !name(collection) || !validRecordKey(key))
				return invalid();
			return read(
				prefix(app) + '/records/' + collection + '/' + encodeURIComponent(key),
				(b) => (isRecord(b) && b.key === key ? b : undefined),
			);
		},
		async document(app: string, document: string) {
			if (!appId(app) || !name(document)) return invalid();
			return read(prefix(app) + '/documents/' + document, (b) => {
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
