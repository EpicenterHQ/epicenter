// For Epicenter hosts pinned to this exact build. Application code uses the
// package root. No credentials, endpoints or filesystem paths live here.
export { writeText } from './text.js';
export { nameSlot, validKey } from './shape.js';
export { documentLimit, encodedLimit, documentTooLarge } from './limits.js';
export { follow } from './sync.js';
export { handles } from './cloud-client.js';
export { checkName } from './local.js';
export type { Store } from './replica.js';
export { accountPeer, type AccountPeer } from './sync.js';
export {
	isInventory,
	isPage,
	type DocumentPage,
	documentNames,
} from './cloud-client.js';
export { documentErrors } from './errors.js';
export { errors as cloudErrors, isChange } from './transport.js';

export { yjsPool, validName } from './pool.js';

export { complete } from './replica.js';
