export { local, type LocalDocument } from './local.js';
export { connect, type Destination } from './remote.js';
export {
	sync,
	pull,
	read,
	change,
	stringify,
	type Markdown,
	type Exchange,
	type SyncError,
} from '@epicenter/browser';
export type {
	Connection,
	Sqlite,
	Transaction,
} from '../../browser/src/database.js';
