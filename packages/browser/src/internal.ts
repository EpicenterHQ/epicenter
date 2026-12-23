// For Epicenter hosts pinned to this exact build. Application code uses the
// package root. No credentials, endpoints or filesystem paths live here.
export {
	checkedUpdate,
	connectedValues,
	documentValues,
	studioValues,
	writeText,
} from './document.js';
export { entries, nameSlot, validKey } from './shape.js';
export { documentLimit, encodedLimit, documentTooLarge } from './limits.js';
export { browserStore } from './storage.js';
