// For Epicenter hosts pinned to this exact build. Application code uses the
// package root. No credentials, endpoints or filesystem paths live here.

export {
	type DocumentPage,
	documentNames,
	handles,
	isInventory,
	isPage,
	remoteRecords,
	remoteRemoval,
} from './cloud-client.js';
export { serveDocument } from './serve-document.js';
export { httpDocument } from './http-document.js';
export { documentEndpoint, type Watch } from './sync.js';
export { documentErrors } from './errors.js';
export { documentLimit, documentTooLarge, encodedLimit } from './limits.js';
export { checkName } from './local.js';
export { validName, yjsPool } from './pool.js';
export type { Store } from './replica.js';
export { complete } from './replica.js';
export { nameSlot, validKey } from './shape.js';
export { type AccountPeer, accountPeer, keepSynced } from './sync.js';
export { writeText } from './text.js';
export { errors as cloudErrors, isChange } from './transport.js';

export { ConnectionRequired } from './transport.js';
export { claimDestination, type Destination } from './local.js';
