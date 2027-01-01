export * from '@epicenter/core/document';
export type { Connection, Sqlite, Transaction } from '@epicenter/core/database';
export { document, documents, markdown, local, localFor } from './local.js';
export { cloud, type Space, type Model } from './remote.js';
