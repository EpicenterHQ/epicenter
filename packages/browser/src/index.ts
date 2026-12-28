import { Err, Ok, type UnwrapOk } from 'wellcrafted/result';

import {
	type Approval,
	both,
	cloud,
	connectWith,
	intelligence,
	type IntelligenceUnavailable,
} from './account.js';
import { handles } from './cloud-client.js';

export { field, type Fields } from '../../core/src/field.js';
export type { RecordValues } from '../../core/src/record-fields.js';
export {
	change,
	type FieldValues,
	type Markdown,
	read,
	stringify,
} from '../../core/src/markdown-api.js';
export type { DocumentHandle, DocumentReference, SaveState } from './local.js';
export { local } from './local.js';
export {
	type AccountPeer,
	atGeneration,
	type Exchange,
	pull,
	type SyncError,
	sync,
} from './sync.js';

// Preserve the recursive reconnect type in published declarations.
type DataApproval = ReturnType<typeof connectWith<ReturnType<typeof handles>>>;

type Request =
	| { data: true; intelligence?: false }
	| { data?: false; intelligence: true }
	| { data: true; intelligence: true };

type Connection<R extends Request> = R extends {
	data: true;
	intelligence: true;
}
	? { data: Account; intelligence: Intelligence }
	: R extends { data: true }
		? { data: Account }
		: { intelligence: Intelligence };

type InvalidRequest = { name: 'InvalidRequest'; message: string };
type Outcome<R extends Request> = Approval<
	Connection<R>,
	| InvalidRequest
	| (R extends { data: true; intelligence: true }
			? IntelligenceUnavailable
			: never)
>;

/** Choose a server without opening a popup or starting a session. */
export function createRemote(options: { server: string }) {
	// Missing JavaScript configuration must never trigger the standalone Cloud default.
	const server = options?.server ?? '';

	function connect<R extends Request>(
		request: R & Record<Exclude<keyof R, keyof Request>, never>,
	): Outcome<R>;
	async function connect(request: Request): Outcome<Request> {
		const data =
			request && Object.hasOwn(request, 'data') ? request.data : false;
		const ai =
			request && Object.hasOwn(request, 'intelligence')
				? request.intelligence
				: false;
		if (
			typeof data !== 'boolean' ||
			typeof ai !== 'boolean' ||
			(!data && !ai) ||
			Object.keys(request).some(
				(key) => key !== 'data' && key !== 'intelligence',
			)
		)
			return Err({
				name: 'InvalidRequest',
				message: 'Request Data, Intelligence, or both.',
			});
		if (data && ai) return both(handles, server);
		if (data) {
			const result = await connectWith(handles, server);
			return result.error ? result : Ok({ data: result.data });
		}
		const result = await intelligence(server);
		return result.error ? result : Ok({ intelligence: result.data });
	}
	return {
		/** Request one or both permissions in one popup. Never syncs or runs a model. */
		connect,
		/** Request data access from a user gesture. Sync stays explicit. */
		data: (): DataApproval => connectWith(handles, server),
		/** Request model access independently of any data connection. */
		intelligence: (): ReturnType<typeof intelligence> => intelligence(server),
	};
}

export type Remote = ReturnType<typeof createRemote>;

/** Epicenter Cloud. Use createRemote({ server }) for another origin. */
export const remote: Remote = createRemote({ server: cloud });

export type Account = UnwrapOk<Awaited<DataApproval>>;
export type Intelligence = UnwrapOk<Awaited<ReturnType<typeof intelligence>>>;
export type { JsonValue } from '../../core/src/json.js';
export type {
	Collection as Records,
	Conflict,
	Write,
} from '../../core/src/record-api.js';
export type { ExchangeError, OpenError, StorageError } from './errors.js';
export { materialize } from './materialize.js';
