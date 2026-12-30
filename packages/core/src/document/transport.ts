import { defineErrors, type InferErrors } from 'wellcrafted/error';
import { Ok } from 'wellcrafted/result';

import { cloudRequest } from '../cloud-http.js';
import { isPlainObject } from '../json.js';
import { documentTooLarge } from './limits.js';
import type { Change } from './sync.js';

export type CloudRecord = { key: string; source: string };
type Options = { signal?: AbortSignal };

/** An expired or paused connection can stop a request before any HTTP response. */
export class ConnectionRequired extends Error {}

const exchangeErrors = defineErrors({
	NeedsConnection: () => ({ message: 'Reconnect to continue.' }),
	AccessDenied: (
		message: string = 'This account lacks permission for this operation.',
	) => ({ message }),
	Refused: (status: number | string) =>
		typeof status === 'string'
			? { message: status }
			: {
					status,
					message:
						status === 507
							? 'This app has no remaining storage.'
							: 'Check the request and available storage.',
				},
	DocumentInvalid: (key: string | null) => ({
		status: 422,
		key,
		message: key
			? 'Check the fields on ' + key + ' before syncing again.'
			: 'Check the document before syncing again.',
	}),
	DocumentTooLarge: () => ({
		status: 413,
		message: documentTooLarge,
	}),
	SyncFailed: (
		message: string = 'Could not confirm the document. Sync again when connected.',
	) => ({ message }),
	Aborted: () => ({
		message: 'Exchange stopped. Check the connection before retrying.',
	}),
	ReadFailed: (message: string = 'Could not read this Home. Try again.') => ({
		message,
	}),
});
export type TransportError = InferErrors<typeof exchangeErrors>;
export const errors = {
	...exchangeErrors,
	...defineErrors({
		MissingRecord: () => ({ message: 'This record is no longer available.' }),
		Unconfirmed: () => ({
			message: 'The change may have reached Home. Refresh before trying again.',
		}),
	}),
};

async function errorDetail(response: Response) {
	const data: unknown = await response.json();
	return isPlainObject(data) && isPlainObject(data.error)
		? data.error
		: undefined;
}

const hasKey = (value: unknown): value is { key: string } =>
	!!value &&
	typeof value === 'object' &&
	'key' in value &&
	typeof value.key === 'string';
/** @internal */
export const isRecord = (value: unknown): value is CloudRecord =>
	hasKey(value) && 'source' in value && typeof value.source === 'string';
/** @internal */
export const isList = (value: unknown): value is CloudRecord[] =>
	Array.isArray(value) && value.every(isRecord);

export const isChange = (value: unknown): value is Change =>
	!!value &&
	typeof value === 'object' &&
	'stateVector' in value &&
	typeof value.stateVector === 'string' &&
	'update' in value &&
	typeof value.update === 'string';

/** @internal */
export function requests(
	send: (url: string, init: RequestInit) => Promise<Response>,
) {
	return operations((operation, input, signal) => {
		const plan = cloudRequest(operation, input);
		if (!plan) return Promise.resolve(new Response(null, { status: 400 }));
		return send(plan.path, { ...plan.init, signal });
	});
}

export function operations(
	dispatch: (
		operation: string,
		input: Record<string, unknown>,
		signal?: AbortSignal,
	) => Promise<Response>,
) {
	return async function call<D>(
		collection: string | undefined,
		operation: string,
		input: object,
		valid: (value: unknown) => value is D,
		{ signal }: Options = {},
	) {
		const reading =
			operation === 'documents' ||
			operation === 'collections' ||
			operation === 'list' ||
			operation === 'get' ||
			(operation === 'sync' && !('update' in input));
		const failure = reading
			? errors.ReadFailed
			: operation === 'sync'
				? errors.SyncFailed
				: errors.Unconfirmed;
		try {
			if (signal?.aborted) return errors.Aborted();
			const execute = async (cursor?: string) => {
				signal?.throwIfAborted();
				const response = await dispatch(
					operation,
					{ ...input, collection, cursor },
					signal,
				);
				if (response.status === 401) throw new ConnectionRequired();
				return response;
			};
			const response = await execute();
			signal?.throwIfAborted();
			const { status } = response;
			if (status === 403) return errors.AccessDenied();
			if (operation === 'get' && status === 404) {
				const missing = (await errorDetail(response))?.code === 'NotFound';
				signal?.throwIfAborted();
				return missing ? errors.MissingRecord() : failure();
			}
			if (status === 409) {
				const detail = await errorDetail(response);
				signal?.throwIfAborted();
				if (operation === 'sync' && detail?.code === 'format_mismatch')
					return errors.SyncFailed(
						'This document uses an unsupported format. Keep your local copy and choose a different name.',
					);
				if (detail?.code === 'DocumentReset')
					return errors.SyncFailed(
						'Cloud reset this document. Keep offline edits separate and reconcile before syncing.',
					);
				const conflict = { ok: false, current: detail?.current };
				return operation === 'write' &&
					detail?.code === 'conflict' &&
					valid(conflict)
					? Ok(conflict)
					: failure();
			}
			if (operation === 'sync' && status === 422) {
				const invalid = await response.json().catch(() => null);
				return errors.DocumentInvalid(hasKey(invalid) ? invalid.key : null);
			}
			if (operation === 'sync' && status === 413)
				return errors.DocumentTooLarge();
			if (status === 400 || status === 413 || status === 422 || status === 507)
				return errors.Refused(status);
			if (!response.ok) return failure();
			if (operation === 'remove-document' && status !== 200) return failure();
			if (operation === 'write') {
				if ('next' in input && input.next === null) {
					if (status !== 204) return failure();
				} else if (status !== 200 && status !== 201) return failure();
			}
			let data: unknown = status === 204 ? { ok: true } : await response.json();
			if (operation === 'write' && (!isPlainObject(data) || data.ok !== true))
				return failure();
			if (operation === 'collections')
				data = isPlainObject(data) ? data.collections : undefined;
			if (operation === 'list') {
				const rows: CloudRecord[] = [];
				const seen = new Set<string>();
				for (;;) {
					if (!isPlainObject(data) || !isList(data.records)) return failure();
					for (const row of data.records) rows.push(row);
					if (data.nextCursor === null) break;
					if (
						typeof data.nextCursor !== 'string' ||
						!data.nextCursor ||
						seen.has(data.nextCursor)
					)
						return failure();
					const cursor = data.nextCursor;
					seen.add(cursor);
					const page = await execute(cursor);
					if (page.status === 403) return errors.AccessDenied();
					if (!page.ok) return failure();
					data = await page.json();
				}
				data = rows;
			}
			signal?.throwIfAborted();
			return valid(data) ? Ok(data) : failure();
		} catch (cause) {
			if (cause instanceof ConnectionRequired) return errors.NeedsConnection();
			return failure();
		}
	};
}
