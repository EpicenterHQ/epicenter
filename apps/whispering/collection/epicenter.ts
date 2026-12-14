import { Database, SQLiteError } from 'bun:sqlite';
import {
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
	ActionError,
	defineData,
	defineEpicenter,
	field,
	Ok,
} from '@epicenter/core';

function files(home: string) {
	return defineData(home, {
		dictations: {
			description: 'kept dictation',
			fields: {
				recordedAt: Object.assign(field.datetime({ optional: true }), {
					pattern: '^[^[]+$',
				}),
			},
		},
	}).dictations;
}

type Files = ReturnType<typeof files>;

function folder(path: string) {
	mkdirSync(path, { recursive: true, mode: 0o700 });
	if (!lstatSync(path).isDirectory())
		throw Error('Kept requires a local directory.');
}

// Whispering holds this same lock from the first read through the rename.
// Never block Bun's event loop waiting for another JS request to finish.
export async function withDictations<T>(
	home: string,
	work: (records: Files, db: Database) => Promise<T>,
): Promise<T> {
	const dir = join(home, 'data', 'dictations');
	const state = join(home, '.epicenter');
	for (const path of [home, join(home, 'data'), dir, state]) folder(path);
	try {
		writeFileSync(join(state, '.gitignore'), '*\n', { flag: 'wx' });
	} catch (error) {
		if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST'))
			throw error;
	}
	const database = join(state, 'dictations.sqlite');
	const info = lstatSync(database, { throwIfNoEntry: false });
	if (info && !info.isFile())
		throw Error('Expected a regular local dictations database.');
	using db = new Database(database);
	db.run('PRAGMA busy_timeout=0');
	for (let attempt = 0; ; attempt++) {
		try {
			db.run(
				'CREATE TABLE IF NOT EXISTS retired(id TEXT PRIMARY KEY COLLATE NOCASE)',
			);
			db.run('BEGIN IMMEDIATE');
			break;
		} catch (error) {
			if (
				!(error instanceof SQLiteError && error.code === 'SQLITE_BUSY') ||
				attempt >= 100
			)
				throw error;
			await Bun.sleep(25);
		}
	}
	const raw = files(home);
	const retired = (id: string) =>
		!!db.query('SELECT 1 FROM retired WHERE id=?').get(id);
	const problem = (id: string, reason: string) =>
		ActionError.Misfit({
			path: `data/dictations/${id}.md`,
			id,
			problems: [reason],
		});
	function check(id: string) {
		if (!id || /[/:\\\0]/.test(id))
			return problem(id, 'Invalid dictation name');
		const path = join(dir, `${id}.md`);
		const file = lstatSync(path, { throwIfNoEntry: false });
		if (file && !file.isFile())
			return problem(id, 'Expected a regular Markdown file');
		if (file) {
			try {
				new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path));
			} catch {
				return problem(id, 'Cannot read UTF-8 text');
			}
		}
	}
	function writable(id: string) {
		return (
			check(id) ??
			(retired(id)
				? problem(id, 'Deleted dictation. Keep a new copy with a new id.')
				: undefined)
		);
	}
	const records: Files = {
		...raw,
		async get(id) {
			return check(id) ?? (retired(id) ? Ok(undefined) : raw.get(id));
		},
		async list() {
			const items = [];
			for (const name of readdirSync(dir).sort()) {
				if (!name.endsWith('.md') || name === '.md') continue;
				const item = await records.get(name.slice(0, -3));
				if (item.error) items.push(item);
				else if (item.data) items.push(Ok(item.data));
			}
			return items;
		},
		async create(id, value) {
			return writable(id) ?? raw.create(id, value);
		},
		async patch(id, value) {
			return writable(id) ?? raw.patch(id, value);
		},
		async edit(id, compute) {
			return writable(id) ?? raw.edit(id, compute);
		},
		async delete(id) {
			const before = await records.get(id);
			if (before.error) return before;
			if (!before.data) return Ok(false);
			// Retire before unlinking. Even an interrupted delete cannot be replayed as a create.
			db.run('INSERT INTO retired(id) VALUES (?)', [id]);
			db.run('COMMIT');
			return raw.delete(id);
		},
	};
	return await work(records, db);
}

const home = import.meta.dir;
const dictations: Files = {
	...files(home),
	get: (id) => withDictations(home, (records) => records.get(id)),
	list: () => withDictations(home, (records) => records.list()),
	create: (id, value) =>
		withDictations(home, (records) => records.create(id, value)),
	patch: (id, value) =>
		withDictations(home, (records) => records.patch(id, value)),
	edit: (id, compute) =>
		withDictations(home, (records) => records.edit(id, compute)),
	delete: (id) => withDictations(home, (records) => records.delete(id)),
};
export const data = { dictations };
export default defineEpicenter({ data, apps: {} });
