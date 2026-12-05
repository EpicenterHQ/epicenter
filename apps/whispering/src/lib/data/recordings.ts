/**
 * Recordings, in `recordings/`. A recording is two files by id: its audio,
 * `<id>.webm`, and its note, `<id>.md`. The note's front matter says what
 * became of the recording (`Recording`, defined in Rust) and its body is
 * the transcribed text. Either file can be missing: a recording that
 * crashed before its note was written is audio alone. Its time is in its id
 * (`recordedAt` in `feed.ts`), so the note does not repeat it.
 *
 * Rust owns the folder (`worker.rs`): it lists, edits and deletes
 * recordings and sweeps away old ones through its commands (`queries.ts`),
 * so nothing here touches a file. Here is the shape a screen lists.
 */
import { convertFileSrc } from '@tauri-apps/api/core';
import { appLocalDataDir, join } from '@tauri-apps/api/path';
import type { Listed_Serialize, Recording_Serialize } from '../bindings.gen.ts';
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

/** A recording as a screen lists it, from what Rust listed. */
export const saved = ({
	id,
	note,
	text,
	audio,
	busy,
}: Listed_Serialize): SavedRecording => ({
	id,
	at: recordedAt(id),
	note:
		busy && note?.status !== 'cleaning'
			? { status: 'transcribing', durationMs: note?.durationMs ?? 0 }
			: (note ?? undefined),
	text,
	audio: audio ? `${DIR}/${id}.webm` : undefined,
});

export const recordings = {
	/** The path of the note that holds the recording `id`'s transcript. */
	notePath,

	/**
	 * A URL an `<audio>` element plays a recording's `audio` from. Tauri's
	 * asset protocol streams the file and seeks without reading it all;
	 * `main.rs` lets it read `recordings/` and nothing else.
	 */
	audioUrl: async (audio: string) =>
		convertFileSrc(await join(await appLocalDataDir(), audio)),
};
