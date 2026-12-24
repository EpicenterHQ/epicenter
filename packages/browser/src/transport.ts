import { defineErrors, type InferErrors } from 'wellcrafted/error';
import { Ok } from 'wellcrafted/result';

import { cloudRequest } from '../../core/src/cloud-http.js';
import { documentTooLarge } from './limits.js';
import type { Change } from './sync.js';

export type CloudRecord = { key: string; source: string };
type Options = { signal?: AbortSignal };

const exchangeErrors = defineErrors({
	AccessDenied: (
		message: string = 'Check your account and reconnect before continuing.',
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
		Conflict: (current: string | null) => ({
			message: 'The record changed. Reconcile before saving.',
			current,
		}),
		Unconfirmed: () => ({
			message: 'The change may have reached Home. Refresh before trying again.',
		}),
	}),
};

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
			const execute = async (cursor?: string) => {
				const plan = cloudRequest(operation, { ...input, collection, cursor });
				if (!plan) throw Error('Invalid Cloud operation');
				return send(plan.path, { ...plan.init, signal });
			};
			const response = await execute();
			const { status } = response;
			if (status === 401 || status === 403) return errors.AccessDenied();
			if (
				operation === 'get' &&
				status === 404 &&
				(await response.json())?.error?.code === 'NotFound'
			)
				return errors.MissingRecord();
			if (status === 409) {
				const detail = (await response.json())?.error;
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
			let data = status === 204 ? { ok: true } : await response.json();
			if (operation === 'collections') data = data.collections;
			if (operation === 'list') {
				const rows: CloudRecord[] = [];
				let cursor: string | undefined;
				for (;;) {
					if (!isList(data.records)) return failure();
					for (const row of data.records) rows.push(row);
					if (data.nextCursor === null) break;
					if (
						typeof data.nextCursor !== 'string' ||
						!data.nextCursor ||
						data.nextCursor === cursor
					)
						return failure();
					cursor = data.nextCursor;
					const page = await execute(cursor);
					if (!page.ok) return failure();
					data = await page.json();
				}
				data = rows;
			}
			return valid(data) ? Ok(data) : failure();
		} catch {
			return failure();
		}
	};
}
