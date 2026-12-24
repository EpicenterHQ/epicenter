export { local, type DocumentHandle, type DocumentReference } from './local.js';
export { connect, type Destination } from './remote.js';
export {
	sync,
	atGeneration,
	pull,
	read,
	change,
	stringify,
	type Markdown,
	type JsonValue,
	type YjsHandle,
	type YjsReference,
	type SaveState,
	type AccountPeer,
	type Exchange,
	type SyncError,
} from '@epicenter/browser';
export type {
	Connection,
	Sqlite,
	Transaction,
} from '../../browser/src/database.js';
