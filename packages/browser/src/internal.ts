// For Epicenter hosts pinned to this exact build. Application code uses the
// package root. No credentials, endpoints or filesystem paths live here.
export {
	checkedUpdate,
	documentValues,
	insertBatch,
	writeText,
} from './document.js';
export { entries, nameSlot, validKey } from './shape.js';
export { documentLimit, encodedLimit, documentTooLarge } from './limits.js';
export { browserStore } from './storage.js';
export { follow } from './sync.js';
export { handles } from './cloud-client.js';
export { checkName, validName } from './local.js';
export type { Approval, Store } from './document.js';
export { accountPeer, type AccountPeer } from './account-sync.js';
export { isInventory, documentNames } from './cloud-client.js';
export { DocumentError, documentErrors, failure } from './errors.js';
export { errors as cloudErrors, isChange } from './transport.js';
