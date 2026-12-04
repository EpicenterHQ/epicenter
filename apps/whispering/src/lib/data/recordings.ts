/**
 * Recordings, in `recordings/`. A recording is two files by id: its audio,
 * `<id>.webm`, and its note, `<id>.md`. The note's front matter says what
 * became of the recording (`Recording`, defined in Rust) and its body is
 * the text the person got. Either file can be missing: a recording that
 * crashed before its note was written is audio alone. Its time is in its id
 * (`recordedAt` in `feed.ts`), so the note does not repeat it.
 *
 * Rust reads and writes every note (`platform/notes.ts`); this module never
 * sees a note's text as a file. The audio belongs to the recording: it is
 * made with it, has its id, and is deleted with it, so this module owns
 * both files.
 */
import { defineErrors, extractErrorMessage } from 'wellcrafted/error';
import { Ok } from 'wellcrafted/result';
import { olderThan, recordedAt } from '../feed';
import { files } from '../platform/files.ts';
import { type Note, notes, type Recording } from '../platform/notes.ts';

export type { Recording };

const DIR = 'recordings';
const notePath = (id: string) => `${DIR}/${id}.md`;

/** A recording as its files hold it. */
export type SavedRecording = {
	id: string;
	/** When it was made, read from its id, so audio with no note still has a time. */
	at: Date | undefined;
	/** Its note's front matter; undefined for audio whose note was never written. */
	note: Recording | undefined;
	/** The text the person got: the note's body, empty when there is none. */
	text: string;
	/** The path of its audio, when it has any. */
	audio: string | undefined;
};

const RecordingsError = defineErrors({
	ListFailed: ({ cause }: { cause: unknown }) => ({
		message: `Recordings could not be read: ${extractErrorMessage(cause)}`,
		cause,
	}),
	ReadFailed: ({ id, cause }: { id: string; cause: unknown }) => ({
		message: `Recording ${id} could not be read: ${extractErrorMessage(cause)}`,
		id,
		cause,
	}),
	WriteFailed: ({ id, cause }: { id: string; cause: unknown }) => ({
		message: `Recording ${id} could not be saved: ${extractErrorMessage(cause)}`,
		id,
		cause,
	}),
	DeleteFailed: ({ id, cause }: { id: string; cause: unknown }) => ({
		message: `Recording ${id} could not be deleted: ${extractErrorMessage(cause)}`,
		id,
		cause,
	}),
});

/** The id and kind of a file in `recordings/`, or undefined for a file that is neither a note nor audio. */
function parseName(name: string) {
	const dot = name.lastIndexOf('.');
	const id = name.slice(0, dot);
	const extension = name.slice(dot + 1);
	if (dot <= 0) return undefined;
	if (extension === 'md') return { id, kind: 'note' as const };
	if (extension === 'webm') return { id, kind: 'audio' as const };
	return undefined;
}

export const recordings = {
	/** The path of the note that holds the recording `id`'s transcript. */
	notePath,

	/** Every recording, oldest first (ids sort by time). One read for every note. */
	async list() {
		const listed = await files.list(DIR);
		if (listed.error)
			return RecordingsError.ListFailed({ cause: listed.error });
		const byId = new Map<string, { note: boolean; audio?: string }>();
		for (const name of listed.data) {
			const parsed = parseName(name);
			if (!parsed) continue;
			const entry = byId.get(parsed.id) ?? { note: false };
			if (parsed.kind === 'note') entry.note = true;
			else entry.audio = `${DIR}/${name}`;
			byId.set(parsed.id, entry);
		}
		const read = await notes.read(
			[...byId].filter(([, entry]) => entry.note).map(([id]) => id),
		);
		if (read.error !== null)
			return RecordingsError.ListFailed({ cause: read.error });
		const noteOf = new Map(read.data.map((note) => [note.id, note]));
		return Ok(
			[...byId]
				.sort(([a], [b]) => (a < b ? -1 : 1))
				.map(([id, { audio }]): SavedRecording => {
					const note = noteOf.get(id);
					return {
						id,
						at: recordedAt(id),
						note: note?.recording,
						text: note?.text ?? '',
						audio,
					};
				}),
		);
	},

	/** A URL an `<audio>` element plays the recording `id`'s audio at `audio` from. */
	async audioUrl(id: string, audio: string) {
		const url = await files.url(audio);
		if (url.error) return RecordingsError.ReadFailed({ id, cause: url.error });
		return url;
	},

	/** The note of the recording `id`; undefined when it has none. */
	async read(id: string) {
		const read = await notes.read([id]);
		if (read.error !== null)
			return RecordingsError.ReadFailed({ id, cause: read.error });
		return Ok(read.data[0]);
	},

	/**
	 * Write the note of the recording `id`: what became of it, and the text
	 * the person got. After a recording stops, the recorder has already
	 * written the audio beside it.
	 */
	async write(note: Note) {
		const written = await notes.write(note);
		if (written.error !== null)
			return RecordingsError.WriteFailed({
				id: note.id,
				cause: written.error,
			});
		return Ok(undefined);
	},

	/**
	 * Replace the text of the recording `id` with a person's own. The text
	 * is theirs now, so the note stops saying what went wrong on the way:
	 * one that was pasted or copied stays so and keeps its `original`, and
	 * any other reads as copied. A recording with audio and no note gets one.
	 */
	async edit({ id, text }: { id: string; text: string }) {
		const read = await recordings.read(id);
		if (read.error) return read;
		const was = read.data?.recording;
		const delivered = was?.status === 'pasted' || was?.status === 'copied';
		return recordings.write({
			id,
			recording: {
				status: delivered ? was.status : 'copied',
				durationMs: was?.durationMs ?? 0,
				...(delivered && was.original !== undefined
					? { original: was.original }
					: {}),
			},
			text,
		});
	},

	/** How many bytes the recordings hold, notes and audio together. */
	async size() {
		const size = await files.size(DIR);
		if (size.error) return RecordingsError.ListFailed({ cause: size.error });
		return size;
	},

	/**
	 * Delete every recording made more than `keepDays` days ago, note and
	 * audio, but for the ids in `except`. Answers how many went.
	 */
	async deleteOlderThan({
		keepDays,
		except = [],
	}: {
		keepDays: number;
		except?: readonly string[];
	}) {
		const listed = await files.list(DIR);
		if (listed.error)
			return RecordingsError.ListFailed({ cause: listed.error });
		const ids = new Set(
			listed.data.flatMap((name) => parseName(name)?.id ?? []),
		);
		const old = olderThan([...ids], keepDays, new Date()).filter(
			(id) => !except.includes(id),
		);
		for (const id of old) {
			const deleted = await recordings.delete({ id });
			if (deleted.error) return deleted;
		}
		return Ok(old.length);
	},

	/** Delete the recording's note and audio, whichever are there. */
	async delete({ id }: { id: string }) {
		for (const path of [notePath(id), `${DIR}/${id}.webm`]) {
			const removed = await files.remove(path);
			if (removed.error)
				return RecordingsError.DeleteFailed({ id, cause: removed.error });
		}
		return Ok(undefined);
	},
};
