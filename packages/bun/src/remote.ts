import { type Exchange, pull } from '@epicenter/browser';
import {
	accountPeer,
	checkName,
	cloudErrors,
	documentNames,
	failure,
	isChange,
	isInventory,
} from '@epicenter/browser/internal/document';
import { openGrant } from '@epicenter/core/cloud';
import { Ok } from 'wellcrafted/result';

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
	if (error) throw failure(error);
	if (!/^app-[a-f0-9]{32}$/.test(grant.app))
		throw Error('Expected a connected app.');
	const { access, app, call } = grant;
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
	return Object.assign(accountPeer(app, signal, exchange, access !== 'edit'), {
		access,
		disconnect() {
			controller.abort();
		},
		async documents() {
			signal.throwIfAborted();
			const { data, error } = await call('collections', {});
			signal.throwIfAborted();
			if (error) throw failure(error);
			if (!isInventory(data)) throw Error('Invalid document inventory.');
			return documentNames(data);
		},
		async snapshot(name: string) {
			signal.throwIfAborted();
			const copy = createMemoryDocument(name);
			try {
				await pull(copy, exchange(name), signal);
				const { get, entries, encodedSize, close, materialize } = copy;
				return {
					name,
					get,
					entries,
					encodedSize,
					close,
					materialize,
					[Symbol.dispose]: close,
				};
			} catch (error) {
				copy.close();
				throw error;
			}
		},
	});
}

/** Verify the CLI grant once. Connecting performs no document I/O. */
export function connect(destination: Destination) {
	return connectWith(destination, openGrant);
}
