// For a pinned host providing its own paths, credential store or document lifetime.
import { adoptLegacyDocumentName as adopt } from './storage.js';

/** One-time operation on a closed store. Verify the original name and binding independently first. */
export function adoptLegacyDocumentName(
	path: string,
	expected: { name: string; destination: { server: string; id: string } },
): void {
	adopt(path, expected);
}
export { bunLocal, bunSqlite, openDatabase } from './sql.js';
