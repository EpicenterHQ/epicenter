/**
 * Recordings, in `recordings/`. A recording is two files by id: its audio,
 * `<id>.webm`, and its note, `<id>.md`. The note's front matter says what
 * became of the recording (`Recording`, defined in Rust) and its body is
 * the transcribed text. Either file can be missing: a recording that
 * crashed before its note was written is audio alone. Its time is in its id
 * (`recordedAt` in `feed.ts`), so the note does not repeat it.
 *
 * Rust owns the folder (`worker.rs`): it lists, edits and deletes
 * recordings and sweeps away old ones, so nothing here touches a file.
 * Each call names its failure for the screens.
 */
import { convertFileSrc } from '@tauri-apps/api/core';
import { appLocalDataDir, join } from '@tauri-apps/api/path';
import { defineErrors, extractErrorMessage } from 'wellcrafted/error';
import { Ok } from 'wellcrafted/result';
import { commands, type Recording_Serialize } from '../bindings.gen.ts';
import { recordedAt } from '../feed';

// A read of one of these fields returns undefined when its status omits it.
type ReadableRecording<T> = T extends Recording_Serialize
	? T & {
			[Field in Exclude<'original' | 'problem' | 'reason', keyof T>]?: never;
		}
	: never;

/** A note's front matter as Rust writes it: what became of the recording, by `status`. */
export type Recording = ReadableRecording<Recording_Serialize>;

const DIR = 'recordings';
const notePath = (id: string) => `${DIR}/${id}.md`;

/** A recording as its files hold it. */
export type SavedRecording = {
	id: string;
	/** When it was made, read from its id, so audio with no note still has a time. */
	at: Date | undefined;
	/**
	 * Its note's front matter; undefined for audio whose note was never
	 * written. `transcribing` while the worker has it: a recording
	 * transcribed again keeps its note as it was until the try ends,
	 * and the list alone says it is busy.
	 */
	note: Recording | undefined;
	/** The transcribed text: the note's body, empty when there is none. */
	text: string;
	/** The path of its audio, when it has any. */
	audio: string | undefined;
};

const RecordingsError = defineErrors({
	ListFailed: ({ cause }: { cause: unknown }) => ({
		message: `Recordings could not be read: ${extractErrorMessage(cause)}`,
		cause,
	}),
	WriteFailed: ({ id, cause }: { id: string; cause: unknown }) => ({
		message: `Recording ${id} could not be saved: ${extractErrorMessage(cause)}`,
		id,
		cause,
	}),
	DeleteFailed: ({ cause }: { cause: unknown }) => ({
		message: `Recordings could not be deleted: ${extractErrorMessage(cause)}`,
		cause,
	}),
});

export const recordings = {
	/** The path of the note that holds the recording `id`'s transcript. */
	notePath,

	/** Every recording, oldest first (ids sort by time). One call reads every note. */
	async list() {
		const { data, error } = await commands.recordingsList();
		if (error !== null) return RecordingsError.ListFailed({ cause: error });
		return Ok(
			data.map(
				({ id, note, text, audio, busy }): SavedRecording => ({
					id,
					at: recordedAt(id),
					note:
						busy && note?.status !== 'cleaning'
							? { status: 'transcribing', durationMs: note?.durationMs ?? 0 }
							: (note ?? undefined),
					text,
					audio: audio ? `${DIR}/${id}.webm` : undefined,
				}),
			),
		);
	},

	/**
	 * A URL an `<audio>` element plays a recording's `audio` from. Tauri's
	 * asset protocol streams the file and seeks without reading it all;
	 * `main.rs` lets it read `recordings/` and nothing else.
	 */
	audioUrl: async (audio: string) =>
		convertFileSrc(await join(await appLocalDataDir(), audio)),

	/**
	 * Replace the text of the recording `id` with a person's own. Only the
	 * body changes: the status says how the recording's text was delivered,
	 * and an edit delivers nothing. Refused while it is being transcribed.
	 */
	async edit({ id, text }: { id: string; text: string }) {
		const { error } = await commands.recordingEdit(id, text);
		if (error !== null)
			return RecordingsError.WriteFailed({ id, cause: error });
		return Ok(undefined);
	},

	/** How many bytes the recordings hold, notes and audio together. */
	async size() {
		const { data, error } = await commands.recordingsSize();
		if (error !== null) return RecordingsError.ListFailed({ cause: error });
		return Ok(data);
	},

	/**
	 * Delete every recording made more than `keepDays` days ago, note and
	 * audio, but one still being transcribed. Answers how many went.
	 */
	async deleteOlderThan({ keepDays }: { keepDays: number }) {
		const { data, error } = await commands.recordingsDeleteOlder(keepDays);
		if (error !== null) return RecordingsError.DeleteFailed({ cause: error });
		return Ok(data);
	},

	/** Delete the recording's note and audio; one being transcribed is cancelled. */
	async delete({ id }: { id: string }) {
		const { error } = await commands.recordingDelete(id);
		if (error !== null) return RecordingsError.DeleteFailed({ cause: error });
		return Ok(undefined);
	},
};
