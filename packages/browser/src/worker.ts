import { database, openSql } from '@epicenter/core/database';

import { browserLocal } from './opfs.js';

export type { Sqlite, Connection, Transaction } from '@epicenter/core/database';

const files = browserLocal((name) => 'epicenter-sqlite-' + name);
/** Import only inside a dedicated worker. The browser supplies the site origin. */
export const local = {
	sqlite(name: string) {
		return openSql(async () => database(await files.sqlite(name)));
	},
	removeSqlite(name: string) {
		return openSql(() => files.removeSqlite(name));
	},
};
