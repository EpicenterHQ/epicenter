export { local, type MarkdownHandle, type MarkdownReference } from './local.js';
export { connect, type Destination } from './remote.js';
export {
	sync,
	atGeneration,
	pull,
	read,
	change,
	stringify,
	materialize,
	type Markdown,
	type JsonValue,
	type NativeDocument,
	type DocumentHandle,
	type DocumentReference,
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
