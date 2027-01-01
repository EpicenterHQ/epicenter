import type { Database } from '@tursodatabase/database-wasm/vite';

import schema from '../../library.sql?raw';

export type NewRecording = {
	id: string;
	recordedAt: string;
	durationMs: number | null;
	transcript?: string | null;
	originalTranscript?: string | null;
};

// Turso's worker shares OPFS handles within a page. Closing a second
// connection would release both files underneath the first one.
let open = false;

export async function openRecordings() {
	if (open) throw new Error('The recording library is already open.');
	if (!crossOriginIsolated) {
		throw new Error('The recording library requires cross-origin isolation.');
	}

	open = true;
	try {
		const root = await navigator.storage.getDirectory();
		const files = await root.getDirectoryHandle('recordings', { create: true });
		const { connect } = await import('@tursodatabase/database-wasm/vite');
		const db = await connect('whispering.sqlite');
		try {
			return await library(db, files);
		} catch (error) {
			await db.close();
			throw error;
		}
	} catch (error) {
		open = false;
		throw error;
	}
}

// A timeId encodes the start of the take. The file timestamp is closer to
// the end, but is the only timestamp available for an unfamiliar name.
function recordedAt(id: string, file: File) {
	const stamp = id.match(/^(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d)-(\d{3})Z-/);
	if (stamp) {
		const iso = `${stamp[1]}:${stamp[2]}:${stamp[3]}.${stamp[4]}Z`;
		if (Number.isFinite(Date.parse(iso))) return iso;
	}
	return new Date(file.lastModified).toISOString();
}

async function library(db: Database, files: FileSystemDirectoryHandle) {
	async function finishDelete(id: string) {
		try {
			await files.removeEntry(`${id}.webm`);
		} catch (error) {
			if (!(error instanceof DOMException && error.name === 'NotFoundError')) {
				throw error;
			}
		}
		await db.run('DELETE FROM recordings WHERE id = ?', id);
	}

	await db.exec(schema);
	const known = new Set<string>();
	for (const { id, status } of await db.all(
		'SELECT id, status FROM recordings',
	)) {
		if (status === 'deleting') await finishDelete(id);
		else known.add(id);
	}

	// A tab can close between committing audio and inserting its row.
	// An interrupted writable leaves an empty file, never a playable take.
	for await (const file of files.values()) {
		if (file.kind !== 'file' || !file.name.endsWith('.webm')) continue;
		const id = file.name.slice(0, -'.webm'.length);
		if (!id || known.has(id)) continue;
		const audio = await file.getFile();
		if (!audio.size) continue;
		await db.run(
			'INSERT INTO recordings (id, recorded_at) VALUES (?, ?)',
			id,
			recordedAt(id, audio),
		);
	}

	// Serialize the whole operation, including file I/O outside SQL.
	let pending = Promise.resolve();
	let closed = false;
	function run<T>(operation: () => Promise<T>) {
		if (closed)
			return Promise.reject(new Error('The recording library is closed.'));
		const result = pending.then(operation);
		pending = result.then(
			() => {},
			() => {},
		);
		return result;
	}

	// An insert can fail after the file has committed. Retrying with the same
	// Blob can finish that insert without ever overwriting an existing take.
	const written = new WeakMap<Blob, string>();

	return {
		list(): Promise<Required<NewRecording>[]> {
			return run(() =>
				db.all(`SELECT id, coalesce(recorded_at, '') AS recordedAt,
					duration_ms AS durationMs, transcript, original_transcript AS originalTranscript
					FROM recordings ORDER BY recorded_at, id`),
			);
		},

		latest(): Promise<{ transcript: string | null } | undefined> {
			return run(() =>
				db.get(
					'SELECT transcript FROM recordings ORDER BY recorded_at DESC, id DESC LIMIT 1',
				),
			);
		},

		get(id: string): Promise<{ transcript: string | null } | undefined> {
			return run(() =>
				db.get('SELECT transcript FROM recordings WHERE id = ?', id),
			);
		},

		save(entry: NewRecording, audio: Blob) {
			return run(async () => {
				const { id } = entry;
				if (!id || !audio.size)
					throw new Error('Missing recording ID or audio.');
				if (await db.get('SELECT id FROM recordings WHERE id = ?', id)) {
					throw new Error('This recording already exists.');
				}
				const file = await files.getFileHandle(`${id}.webm`, { create: true });
				const { size } = await file.getFile();
				if (!size) {
					await audio.stream().pipeTo(await file.createWritable());
					written.set(audio, id);
				} else if (written.get(audio) !== id || size !== audio.size) {
					throw new Error('Audio already exists for this recording.');
				}
				await db.run(
					`INSERT INTO recordings
						(id, recorded_at, duration_ms, transcript, original_transcript)
						VALUES (?, ?, ?, ?, ?)`,
					id,
					entry.recordedAt,
					entry.durationMs,
					entry.transcript ?? null,
					entry.originalTranscript ?? null,
				);
				written.delete(audio);
			});
		},

		audio(id: string): Promise<Blob> {
			return run(async () => {
				const handle = await files.getFileHandle(`${id}.webm`);
				const file = await handle.getFile();
				return file.slice(0, file.size, 'audio/webm');
			});
		},

		remove(id: string) {
			return run(async () => {
				// Persist intent before touching audio, so either half can be retried.
				const { changes } = await db.run(
					"UPDATE recordings SET status = 'deleting' WHERE id = ?",
					id,
				);
				if (changes) await finishDelete(id);
			});
		},

		correct(id: string, base: string, text: string) {
			return run(async () => {
				const { changes } = await db.run(
					`UPDATE recordings
						SET original_transcript = coalesce(original_transcript, transcript),
							transcript = ?
						WHERE id = ? AND coalesce(transcript, '') = ? AND status IS NOT 'deleting'`,
					text,
					id,
					base,
				);
				if (!changes)
					throw new Error(
						'The recording changed or was deleted. Copy your draft before closing.',
					);
			});
		},

		async close() {
			if (closed) return pending;
			closed = true;
			pending = pending.then(() => db.close());
			try {
				await pending;
			} finally {
				open = false;
			}
		},
	};
}
