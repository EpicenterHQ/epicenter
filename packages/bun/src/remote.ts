import type { Exchange, RemoteDocument } from '@epicenter/browser';
import {
	documentLimit,
	documentTooLarge,
} from '@epicenter/browser/internal/document';
import { openGrant } from '@epicenter/core/cloud';
import { defineErrors } from 'wellcrafted/error';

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

export function checkName(name: string) {
	if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{0,62}$/.test(name))
		throw Error('Invalid document name.');
}

export type Destination = Parameters<typeof openGrant>[0];
export async function connectWith(
	destination: Destination,
	authorize: typeof openGrant,
) {
	const { data: grant, error } = await authorize(destination);
	if (error) throw Object.assign(Error(error.message), error);
	if (!/^app-[a-f0-9]{32}$/.test(grant.app))
		throw Error('Expected a connected app.');
	const { access, app, call } = grant;
	function document(name: string) {
		checkName(name);
		const exchange: Exchange = async (input, { signal }) => {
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
		return Object.freeze({
			address: 'https://auth.epicenter.so/spaces/' + app + '/' + name,
			exchange,
			limit: documentLimit,
			access,
		} satisfies RemoteDocument & { access: typeof access });
	}
	return { access, document };
}

/** Verify the CLI grant once. Getting a reference performs no document I/O. */
export function connect(destination: Destination) {
	return connectWith(destination, openGrant);
}
