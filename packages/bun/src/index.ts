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
	ConfirmationRequired,
	DocumentError,
} from '@epicenter/browser';
export type { Connection, Sqlite } from '../../browser/src/sqlite.js';
