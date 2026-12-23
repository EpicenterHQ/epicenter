import { type Exchange, pull } from '@epicenter/browser';
import {
	accountPeer,
	checkName,
	cloudErrors,
	documentErrors,
	documentNames,
	isChange,
	isInventory,
	validName,
} from '@epicenter/browser/internal/document';
import { openGrant } from '@epicenter/core/cloud';
import { Err, Ok } from 'wellcrafted/result';

import { createMemoryDocument } from './local.js';

const denied = () =>
	cloudErrors.AccessDenied(
		'Check your account, origin and permission. Sign in again if access expired.',
	);

export type Destination = Parameters<typeof openGrant>[0];
export async function connectWith(
	destination: Destination,
	authorize: typeof openGrant,
) {
	const { data: grant, error } = await authorize(destination);
	if (error) return Err(error);
	if (!/^app-[a-f0-9]{32}$/.test(grant.app)) return denied();
	const { access, call } = grant;
	function exchange(name: string): Exchange {
		checkName(name);
		return async (input, { signal }) => {
			signal.throwIfAborted();
			const push = input.update !== undefined;
			if (push && access !== 'edit') return denied();
			const { data, error } = await call(push ? 'sync' : 'pull', {
				...input,
				collection: name,
			});
			signal.throwIfAborted();
			if (error?.name === 'DocumentTooLarge')
				return cloudErrors.DocumentTooLarge();
			if (error?.name === 'Refused') return cloudErrors.Refused(error.message);
			if (error?.name === 'NotStarted') return denied();
			if (!isChange(data))
				return push
					? cloudErrors.SyncFailed()
					: cloudErrors.ReadFailed('Could not read the document.');
			return Ok({ stateVector: data.stateVector, update: data.update });
		};
	}
	const controller = new AbortController();
	const { signal } = controller;
	return Ok(
		Object.assign(accountPeer(signal, exchange, access !== 'edit'), {
			access,
			disconnect() {
				controller.abort();
			},
			async documents() {
				if (signal.aborted) return cloudErrors.Aborted();
				const { data, error } = await call('collections', {});
				if (signal.aborted) return cloudErrors.Aborted();
				if (error) return Err(error);
				if (!isInventory(data))
					return cloudErrors.ReadFailed('Invalid document inventory.');
				return Ok(documentNames(data));
			},
			async snapshot(name: string) {
				if (signal.aborted) return cloudErrors.Aborted();
				if (!validName(name)) return documentErrors.InvalidDocumentName();
				const copy = createMemoryDocument(name);
				const result = await pull(copy, exchange(name), signal);
				if (result.error) {
					copy.close();
					return result;
				}
				const { get, entries, encodedSize, close, materialize } = copy;
				return Ok({
					name,
					get,
					entries,
					encodedSize,
					close,
					materialize,
					[Symbol.dispose]: close,
				});
			},
		}),
	);
}

/** Verify the CLI grant once. Connecting performs no document I/O. */
export function connect(destination: Destination) {
	return connectWith(destination, openGrant);
}
