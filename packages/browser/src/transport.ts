import { defineErrors, type InferErrors } from 'wellcrafted/error';
import { Ok, type Result } from 'wellcrafted/result';

import { documentTooLarge } from './limits.js';

export type CloudRecord = { key: string; source: string };
type Options = { signal?: AbortSignal };

export const errors = defineErrors({
	AccessDenied: () => ({
		message: 'Sign in to the original Home before continuing.',
	}),
	MissingRecord: () => ({ message: 'This record is no longer available.' }),
	Refused: (status: number) => ({
		status,
		message:
			status === 507
				? 'This app already uses all 32 collection names. Use an existing name.'
				: 'Check the record and available storage.',
	}),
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
	SyncFailed: () => ({
		message: 'Could not confirm the document. Sync again when connected.',
	}),
	ReadFailed: () => ({ message: 'Could not read this Home. Try again.' }),
	Unconfirmed: () => ({
		message: 'The change may have reached Home. Refresh before trying again.',
	}),
});
export type CloudError = InferErrors<typeof errors>;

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

/** @internal */
export const isChange = (
	value: unknown,
): value is { stateVector: string; update: string } =>
	!!value &&
	typeof value === 'object' &&
	'stateVector' in value &&
	typeof value.stateVector === 'string' &&
	'update' in value &&
	typeof value.update === 'string';

/** @internal */
export function requests(
	path: string,
	send: (url: string, init: RequestInit) => Promise<Response>,
) {
	return async function call<D>(
		collection: string,
		operation: string,
		input: object,
		valid: (value: unknown) => value is D,
		{ signal }: Options = {},
	): Promise<Result<D, CloudError>> {
		const reading =
			operation === 'list' ||
			operation === 'get' ||
			(operation === 'sync' && !('update' in input));
		const failure = reading
			? errors.ReadFailed
			: operation === 'sync'
				? errors.SyncFailed
				: errors.Unconfirmed;
		try {
			const response = await send(path + operation, {
				method: 'POST',
				redirect: 'error',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ ...input, collection }),
				signal,
			});
			const { status } = response;
			if (status === 401 || status === 403) return errors.AccessDenied();
			if (
				operation === 'get' &&
				status === 404 &&
				(await response.json())?.missing === true
			)
				return errors.MissingRecord();
			if (status === 409) {
				const conflict = await response.json();
				return operation === 'write' &&
					conflict?.ok === false &&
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
			const data: unknown = await response.json();
			return valid(data) ? Ok(data) : failure();
		} catch {
			return failure();
		}
	};
}

/** @internal */
export function documents<T>(
	open: (name: string, forget: () => void) => Promise<T>,
) {
	const pending = new Map<string, Promise<T>>();
	return (name: string) => {
		let handle = pending.get(name);
		if (!handle) {
			handle = open(name, () => pending.delete(name));
			pending.set(name, handle);
			void handle.catch(() => pending.delete(name));
		}
		return handle;
	};
}
