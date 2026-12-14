import type { Database } from 'bun:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { defineAction, defineEpicenter, field, Ok } from '@epicenter/core';
import { data, withDictations } from '../collection/epicenter.ts';

type Passage = { body: string; recordedAt?: string };
type Records = typeof data.dictations;
const timeId = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[a-z0-9]{8}$/;

// No file paths, arbitrary front matter, audio or pre-cleanup text.
function digest({ body, recordedAt }: Passage) {
	return createHash('sha256')
		.update(JSON.stringify([body, recordedAt]))
		.digest('hex');
}

async function read(records: Records, id: string) {
	if (!timeId.test(id)) throw Error('Choose a Whispering Saved text ID.');
	const item = await records.get(id);
	if (item.error) throw Error(item.error.message);
	return item.data;
}

// The ID and both receipt tables travel with the home when it moves.
function identity(db: Database) {
	db.run('CREATE TABLE IF NOT EXISTS archive(identity TEXT NOT NULL)');
	const home = db
		.query<{ identity: string }, []>('SELECT identity FROM archive')
		.get();
	if (home) return home.identity;
	const id = randomUUID();
	db.run('INSERT INTO archive VALUES (?)', [id]);
	return id;
}

function persist(path: string) {
	const fd = openSync(path, 'r');
	try {
		fsyncSync(fd);
	} finally {
		closeSync(fd);
	}
}

// Reserve before publishing the file. If the process dies, the next check
// can finish a matching file. Never infer delivery from an unrelated file,
// and never replace a file that was edited or removed in the meantime.
async function inspect(
	home: string,
	records: Records,
	db: Database,
	id: string,
) {
	const homeId = identity(db);
	db.run(
		'CREATE TABLE IF NOT EXISTS receipts(id TEXT PRIMARY KEY, digest TEXT NOT NULL)',
	);
	db.run(
		'CREATE TABLE IF NOT EXISTS incoming(id TEXT PRIMARY KEY, digest TEXT NOT NULL)',
	);
	const accepted = db
		.query<{ digest: string }, [string]>(
			'SELECT digest FROM receipts WHERE id=?',
		)
		.get(id);
	const deleted = !!db.query('SELECT 1 FROM retired WHERE id=?').get(id);
	if (accepted || deleted)
		return {
			homeId,
			id,
			digest: accepted?.digest ?? null,
			deleted,
			available: false,
		};
	const pending = db
		.query<{ digest: string }, [string]>(
			'SELECT digest FROM incoming WHERE id=?',
		)
		.get(id);
	const file = await read(records, id);
	if (pending && file && pending.digest === digest(file)) {
		const folder = join(home, 'data', 'dictations');
		persist(join(folder, `${id}.md`));
		if (process.platform !== 'win32') persist(folder);
		db.run('INSERT INTO receipts VALUES (?,?)', [id, pending.digest]);
		db.run('DELETE FROM incoming WHERE id=?', [id]);
		return { homeId, id, digest: pending.digest, deleted, available: false };
	}
	return { homeId, id, digest: null, deleted, available: !file && !pending };
}

export function archiveTrial(home: string) {
	const id = field.text({ pattern: timeId.source });
	const link = defineAction({
		description:
			'Make a Whispering link for your own private Epicenter. Enter its HTTPS origin, including the port.',
		mcp: false,
		input: { origin: field.text() },
		run: ({ origin }) =>
			withDictations(home, async (_, db) => {
				const url = new URL(origin);
				if (
					!(url.protocol === 'https:' && url.hostname.endsWith('.ts.net')) &&
					!(
						url.protocol === 'http:' &&
						url.hostname === '127.0.0.1' &&
						url.port
					)
				)
					throw Error(
						'Use your private Tailscale HTTPS origin or a local development server.',
					);
				if (origin !== url.origin && origin !== `${url.origin}/`)
					throw Error('Use the origin only.');
				const homeId = identity(db);
				db.run('COMMIT');
				return Ok(`${url.origin}/#${homeId}`);
			}),
	});
	const check = defineAction({
		description: 'Check a receipt and recover any matching interrupted write.',
		mcp: false,
		input: { id, homeId: field.text() },
		run: ({ id, homeId }) =>
			withDictations(home, async (records, db) => {
				if (identity(db) !== homeId) throw Error('Wrong home.');
				const answer = await inspect(home, records, db, id);
				db.run('COMMIT');
				return Ok(answer);
			}),
	});
	const receive = defineAction({
		description:
			'Accept one copy of a saved passage. Retries cannot modify it.',
		mcp: false,
		input: {
			id,
			homeId: field.text(),
			body: field.text({ pattern: '\\S' }),
			recordedAt: field.datetime({ optional: true }),
		},
		run: ({ id, homeId, body, recordedAt }) =>
			withDictations(home, async (records, db) => {
				if (identity(db) !== homeId) throw Error('Wrong home.');
				const before = await inspect(home, records, db, id);
				const copy = recordedAt ? { body, recordedAt } : { body };
				const hash = digest(copy);
				if (before.digest && before.digest !== hash)
					throw Error('This ID already has a different receipt.');
				if (!before.available) {
					db.run('COMMIT');
					return Ok(before);
				}
				db.run('INSERT INTO incoming VALUES (?,?)', [id, hash]);
				db.run('COMMIT');
				db.run('BEGIN IMMEDIATE');
				if (
					!(await read(records, id)) &&
					!db.query('SELECT 1 FROM retired WHERE id=?').get(id)
				) {
					const result = await records.create(id, copy);
					if (result.error) throw Error(result.error.message);
				}
				const answer = await inspect(home, records, db, id);
				db.run('COMMIT');
				return Ok(answer);
			}),
	});
	return defineEpicenter({
		data: {
			dictations: {
				description: 'Saved text',
				fields: data.dictations.fields,
				list: () => withDictations(home, (records) => records.list()),
			},
		},
		apps: {
			dictations: {
				description: 'One-way Saved text archive trial',
				actions: { link, check, receive },
			},
		},
	});
}
