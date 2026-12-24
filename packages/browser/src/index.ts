import type { UnwrapOk } from 'wellcrafted/result';

import { connectWith } from './account.js';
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
export { type Intelligence, intelligence } from './account.js';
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

export function connect(issuer?: string) {
	return connectWith(handles, issuer);
}

export type Account = UnwrapOk<Awaited<ReturnType<typeof connect>>>;
export type { JsonValue } from '../../core/src/json.js';
export type {
	Collection as Records,
	Conflict,
	Write,
} from '../../core/src/record-api.js';
export type { ExchangeError, OpenError, StorageError } from './errors.js';
export { materialize } from './materialize.js';
