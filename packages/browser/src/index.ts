import type { UnwrapOk } from 'wellcrafted/result';

import { cloud, connectWith, intelligence } from './account.js';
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
export { intelligence };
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

export function connect(issuer?: string): DataApproval {
	return connectWith(handles, issuer);
}

/** Choose a server without opening a popup or starting a session. */
export function createRemote(options: { server: string }) {
	// Missing JavaScript configuration must never trigger the standalone Cloud default.
	const server = options?.server ?? '';
	return {
		/** Request data access from a user gesture. Sync stays explicit. */
		data: (): DataApproval => connect(server),
		/** Request model access independently of any data connection. */
		intelligence: (): ReturnType<typeof intelligence> => intelligence(server),
	};
}

export type Remote = ReturnType<typeof createRemote>;

/** Epicenter Cloud. Use createRemote({ server }) for another origin. */
export const remote: Remote = createRemote({ server: cloud });

export type Account = UnwrapOk<Awaited<ReturnType<typeof connect>>>;
export type Intelligence = UnwrapOk<Awaited<ReturnType<typeof intelligence>>>;
export type { JsonValue } from '../../core/src/json.js';
export type {
	Collection as Records,
	Conflict,
	Write,
} from '../../core/src/record-api.js';
export type { ExchangeError, OpenError, StorageError } from './errors.js';
export { materialize } from './materialize.js';
