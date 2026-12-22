import { browserLocal } from './opfs.js';

export type { Sqlite, Connection } from './sqlite.js';

/** Import only inside a dedicated worker. The browser supplies the site origin. */
export const local = browserLocal((name) => 'sqlite-' + name);
