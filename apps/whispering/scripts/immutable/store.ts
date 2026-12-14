// Only the loopback experiment opens these folders. Each operation is synchronous
// and the trial owns the only writer. Editors may change files between passes.
import { Database } from 'bun:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import {
	linkSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	renameSync,
	unlinkSync,
	writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { timeId } from '@epicenter/core';

type Entry = { id: string; digest: string; deleted: boolean };
export type Status = Entry & { review: boolean };
type Passage = { body: string; recordedAt?: string };
export type Change = Entry & { text?: string };

function hash(text: string | Buffer) {
	return createHash('sha256').update(text).digest('hex');
}

function markdown({ body, recordedAt }: Passage) {
	if (!body.trim()) throw Error('Choose some words to save.');
	const field =
		recordedAt === undefined
			? ''
			: `recordedAt: ${JSON.stringify(recordedAt)}\n`;
	return `---\n${field}---\n${body}`;
}

function validate({ id, digest, deleted }: Entry) {
	if (
		typeof id !== 'string' ||
		!/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[a-z0-9]{8}$/.test(id) ||
		typeof digest !== 'string' ||
		!/^[a-f0-9]{64}$/.test(digest) ||
		typeof deleted !== 'boolean'
	)
		throw Error('Invalid snapshot');
}

function exists(path: string) {
	return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
}

// Never read a link or discard a file containing even one unexpected byte.
function matches(path: string, digest: string) {
	try {
		return lstatSync(path).isFile() && hash(readFileSync(path)) === digest;
	} catch {
		return false;
	}
}

export function createStore(root: string, homeId: string) {
	const data = join(root, 'data/dictations');
	const state = join(root, '.epicenter');
	mkdirSync(data, { recursive: true, mode: 0o700 });
	mkdirSync(state, { mode: 0o700 });
	writeFileSync(join(state, '.gitignore'), '*\n', { flag: 'wx' });
	using db = new Database(join(state, 'dictations.sqlite'));
	db.run('CREATE TABLE pairing(home TEXT PRIMARY KEY, device TEXT)');
	db.run('INSERT INTO pairing VALUES (?,NULL)', [homeId]);
	db.run('CREATE TABLE shared(id TEXT PRIMARY KEY, digest TEXT NOT NULL)');
	db.run('CREATE TABLE retired(id TEXT PRIMARY KEY COLLATE NOCASE)');
	db.run('CREATE TABLE authorized(tokenHash TEXT PRIMARY KEY)');
}

export function openStore(root: string) {
	const state = join(root, '.epicenter');
	const db = new Database(join(state, 'dictations.sqlite'), {
		readwrite: true,
		create: false,
	});
	const file = (id: string) => join(root, 'data/dictations', `${id}.md`);
	const staged = (id: string) => join(state, `${id}.part`);
	const catalog =
		'SELECT shared.id, digest, retired.id IS NOT NULL AS deleted FROM shared LEFT JOIN retired USING(id)';
	type Row = { id: string; digest: string; deleted: number };
	function lookup(id: string) {
		return db.query<Row, [string]>(`${catalog} WHERE shared.id=?`).get(id);
	}
	// Reopen after a crash at either boundary. A committed membership authorizes
	// publishing only its exact staged bytes, never an unrelated existing file.
	function inspect(row: Row): Status {
		const { id, digest } = row;
		const path = file(id);
		const part = staged(id);
		const deleted = Boolean(row.deleted);
		let review = false;
		if (deleted) {
			if (exists(part) && matches(part, digest)) unlinkSync(part);
			if (exists(path)) {
				const trash = join(state, `${id}.trash.md`);
				if (matches(path, digest) && !exists(trash)) renameSync(path, trash);
				else review = true;
			}
		} else {
			const stagedCopy = exists(part) && matches(part, digest);
			if (!exists(path) && stagedCopy) linkSync(part, path);
			review = !matches(path, digest);
			if (!review && stagedCopy) unlinkSync(part);
		}
		return { id, digest, deleted, review };
	}

	function read(id: string): (Status & Change) | undefined {
		const row = lookup(id);
		if (!row) return;
		const entry = inspect(row);
		if (entry.deleted || entry.review) return entry;
		const text = readFileSync(file(id), 'utf8');
		return hash(text) === entry.digest
			? { ...entry, text }
			: { ...entry, review: true };
	}

	function apply(change: Change): Status {
		validate(change);
		const { id, digest, deleted, text } = change;
		const known = lookup(id);
		if (known && known.digest !== digest)
			return { ...inspect(known), review: true };
		if (!known && exists(file(id)))
			return { id, digest, deleted: false, review: true };
		if (!known && !deleted) {
			if (
				typeof text !== 'string' ||
				hash(text) !== digest ||
				!/^---\n(?:recordedAt: "[0-9T:Z.+-]+"\n)?---\n[\s\S]*\S/.test(text)
			)
				throw Error('Invalid snapshot content');
			// A crash before committing membership can leave an unclaimed stage.
			// Reuse only identical bytes supplied by a fresh authorized transfer.
			if (exists(staged(id))) {
				if (!matches(staged(id), digest))
					return { id, digest, deleted: false, review: true };
			} else
				writeFileSync(staged(id), text, {
					flag: 'wx',
					mode: 0o600,
					flush: true,
				});
		}
		db.transaction(() => {
			db.run('INSERT OR IGNORE INTO shared VALUES (?,?)', [id, digest]);
			if (deleted) db.run('INSERT OR IGNORE INTO retired VALUES (?)', [id]);
		})();
		const stored = lookup(id);
		if (!stored) throw Error('Membership write failed.');
		return inspect(stored);
	}

	function pairing() {
		const link = db
			.query<{ home: string; device: string | null }, []>(
				'SELECT home,device FROM pairing',
			)
			.get();
		if (!link) throw Error('Missing pairing');
		return link;
	}

	return {
		file,
		pairing,
		apply,
		read,
		page(after: string) {
			return db
				.query<Row, [string]>(
					`${catalog} WHERE shared.id>? ORDER BY shared.id LIMIT 32`,
				)
				.all(after)
				.map(inspect);
		},
		save(passage: Passage) {
			const id = timeId();
			const text = markdown(passage);
			if (!pairing().device)
				writeFileSync(file(id), text, { flag: 'wx', mode: 0o600, flush: true });
			else {
				const result = apply({ id, digest: hash(text), deleted: false, text });
				if (result.review || result.deleted)
					throw Error('Check the local file before saving.');
			}
			return id;
		},
		remove(id: string) {
			const row = lookup(id);
			if (!row) throw Error('This passage is not shared.');
			return apply({ ...row, deleted: true });
		},
		authorize() {
			const token = randomUUID();
			db.run('INSERT INTO authorized VALUES (?)', [hash(token)]);
			return token;
		},
		revoke(token: string) {
			db.run('DELETE FROM authorized WHERE tokenHash=?', [hash(token)]);
		},
		accepts(token: string) {
			return !!db
				.query('SELECT 1 FROM authorized WHERE tokenHash=?')
				.get(hash(token));
		},
		connect(token: string) {
			db.run('UPDATE pairing SET device=?', [token]);
		},
		disconnect() {
			db.run('UPDATE pairing SET device=NULL');
		},
		[Symbol.dispose]() {
			db.close();
		},
	};
}
export type Store = ReturnType<typeof openStore>;
