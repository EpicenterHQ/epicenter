import type { UnwrapOk } from 'wellcrafted/result';

import { connectWith } from './account.js';
import { handles } from './cloud-client.js';
export { intelligence, type Intelligence } from './account.js';
export {
	atGeneration,
	pull,
	sync,
	type Exchange,
	type AccountPeer,
	type SyncError,
} from './sync.js';
export { local } from './local.js';

export {
	read,
	change,
	stringify,
	type Markdown,
} from '../../core/src/markdown-api.js';

export type {
	MarkdownHandle,
	MarkdownReference,
	DocumentReference,
	DocumentHandle,
	SaveState,
} from './local.js';

export function connect(issuer?: string) {
	return connectWith(handles, issuer);
}

export type Account = UnwrapOk<Awaited<ReturnType<typeof connect>>>;
export type {
	OpenError,
	DeleteError,
	SetError,
	StorageError,
	ExchangeError,
} from './errors.js';
export type { JsonValue } from '../../core/src/json.js';
export type { NativeDocument } from './local.js';
export { materialize } from './materialize.js';
