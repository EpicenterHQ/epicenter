import { type Exchange, pull } from '@epicenter/browser';
import {
	accountPeer,
	checkName,
	documentNames,
	documentTooLarge,
	isInventory,
} from '@epicenter/browser/internal/document';
import { openGrant } from '@epicenter/core/cloud';
import { defineErrors } from 'wellcrafted/error';

import { createMemoryDocument } from './local.js';

const errors = defineErrors({
	AccessDenied: () => ({
		message:
			'Check your account, origin and permission. Sign in again if access expired.',
	}),
	DocumentTooLarge: () => ({ status: 413, message: documentTooLarge }),
	Refused: (message: string) => ({ message }),
	ReadFailed: () => ({ message: 'Could not read the document.' }),
	SyncFailed: () => ({
		message: 'Could not confirm the document. Sync again when connected.',
	}),
});

export type Destination = Parameters<typeof openGrant>[0];
export async function connectWith(
	destination: Destination,
	authorize: typeof openGrant,
) {
	const { data: grant, error } = await authorize(destination);
	if (error) throw Object.assign(Error(error.message), error);
	if (!/^app-[a-f0-9]{32}$/.test(grant.app))
		throw Error('Expected a connected app.');
	const { access, call } = grant;
	function exchange(name: string): Exchange {
		checkName(name);
		return async (input, { signal }) => {
			signal.throwIfAborted();
			const push = input.update !== undefined;
			if (push && access !== 'edit') return errors.AccessDenied();
			const { data, error } = await call(push ? 'sync' : 'pull', {
				...input,
				collection: name,
			});
			signal.throwIfAborted();
			if (error?.name === 'DocumentTooLarge') return errors.DocumentTooLarge();
			if (error?.name === 'Refused') return errors.Refused(error.message);
			if (error?.name === 'NotStarted') return errors.AccessDenied();
			if (
				!data ||
				typeof data !== 'object' ||
				!('stateVector' in data) ||
				typeof data.stateVector !== 'string' ||
				!('update' in data) ||
				typeof data.update !== 'string'
			)
				return push ? errors.SyncFailed() : errors.ReadFailed();
			return {
				data: { stateVector: data.stateVector, update: data.update },
				error: null,
			};
		};
	}
	const controller = new AbortController();
	const { signal } = controller;
	return Object.assign(accountPeer(signal, exchange, access !== 'edit'), {
		access,
		disconnect() {
			controller.abort();
		},
		async documents() {
			signal.throwIfAborted();
			const { data, error } = await call('collections', {});
			signal.throwIfAborted();
			if (error) throw Object.assign(Error(error.message), error);
			if (!isInventory(data)) throw Error('Invalid document inventory.');
			return documentNames(data);
		},
		async snapshot(name: string) {
			signal.throwIfAborted();
			const copy = createMemoryDocument(name);
			try {
				const { error } = await pull(copy, exchange(name), signal);
				if (error) throw Object.assign(Error(error.message), error);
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
