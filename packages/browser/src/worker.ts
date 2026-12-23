import { database, openSql } from './database.js';
import { browserLocal } from './opfs.js';

export type { Sqlite, Connection, Transaction } from './database.js';

const files = browserLocal((name) => 'sqlite-' + name);
/** Import only inside a dedicated worker. The browser supplies the site origin. */
export const local = {
	sqlite(name: string) {
		return openSql(async () => database(await files.sqlite(name)));
	},
	removeSqlite(name: string) {
		return openSql(() => files.removeSqlite(name));
	},
};
