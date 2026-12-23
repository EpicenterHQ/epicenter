import { connectWith } from './account.js';
import { handles } from './cloud-client.js';
export { intelligence, type Intelligence } from './account.js';
export { pull, sync, type Exchange } from './sync.js';
export { local } from './local.js';

export {
	read,
	change,
	stringify,
	type Markdown,
} from '../../core/src/markdown-api.js';
export type { LocalDocument } from './local.js';

export function connect(issuer?: string) {
	return connectWith(handles, issuer);
}

export type Account = Awaited<ReturnType<typeof connect>>;
export { type AccountPeer, ConfirmationRequired } from './account-sync.js';
export { DocumentError } from './errors.js';
