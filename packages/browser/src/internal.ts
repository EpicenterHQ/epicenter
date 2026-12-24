// For Epicenter hosts pinned to this exact build. Application code uses the
// package root. No credentials, endpoints or filesystem paths live here.
export {
	checkedUpdate,
	documentHandle,
	localDoc,
	insertBatch,
	writeText,
} from './document.js';
export { entries, nameSlot, validKey } from './shape.js';
export { documentLimit, encodedLimit, documentTooLarge } from './limits.js';
export { browserDocuments } from './local.js';
export { follow } from './sync.js';
export { handles } from './cloud-client.js';
export { checkName } from './local.js';
export type { Store } from './document.js';
export { accountPeer, type AccountPeer } from './sync.js';
export {
	isInventory,
	isPage,
	type DocumentPage,
	documentNames,
} from './cloud-client.js';
export { documentErrors } from './errors.js';
export { errors as cloudErrors, isChange } from './transport.js';

export { documentPool, yjsPool, validName } from './pool.js';

export { complete } from './replica.js';
