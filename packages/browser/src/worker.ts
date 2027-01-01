import { database, openSql } from '@epicenter/core/database';

import { browserLocal } from './opfs.js';

export type { Sqlite, Connection, Transaction } from '@epicenter/core/database';

const files = browserLocal((name) => 'epicenter-sqlite-' + name);
/** Import only inside a dedicated worker. The browser supplies the site origin. */
export function sqlite(name: string) {
	return openSql(async () => database(await files.sqlite(name)));
}

export function removeSqlite(name: string) {
	return openSql(() => files.removeSqlite(name));
}

export const local = { sqlite, removeSqlite };
