import { connectWith, resumeWith } from './account.js';
import { handles } from './cloud-client.js';
export { intelligence, type Intelligence } from './account.js';
export { pull, sync, follow } from './sync.js';
export { local } from './cloud-client.js';

export {
	read,
	change,
	stringify,
	type Markdown,
} from '../../core/src/markdown-api.js';
export type { DocumentHandle, LocalDocument } from './cloud-client.js';

export function connect(issuer?: string) {
	return connectWith(handles, issuer);
}

export function resume(id: string, issuer?: string) {
	return resumeWith(handles, id, issuer);
}
