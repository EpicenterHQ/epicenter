/**
 * A recording's note, `recordings/<id>.md`, read and written by Rust
 * (`recordings.rs`), which holds the one definition of its front matter.
 * Nothing here parses or writes a note's text: `Recording` is generated
 * from the Rust type, and a read answers each note already parsed.
 */
import {
	commands,
	type KeptProblem,
	type Note_Serialize,
	type Recording_Serialize,
} from './bindings.gen.ts';

/**
 * A note's front matter: what became of the recording, by `status`. It is
 * the type as a note reads, plain strings and numbers, which a write takes
 * too.
 */
export type Recording = Recording_Serialize;

/**
 * The problems that say the microphone ended the recording on its own.
 * A recording that was pasted, copied or kept can carry one.
 */
export type EndedProblem = Exclude<
	KeptProblem,
	'NoSpeech' | 'NoTranscriber' | 'Interrupted'
>;

/** A note as read: the recording's id, its front matter and its text. */
export type Note = Note_Serialize;

export const notes = {
	/** The note of each recording of `ids` that has one, every one in one call. */
	read: (ids: readonly string[]) => commands.recordingsRead([...ids]),

	/** Write the note of the recording `id`, replacing the one there. */
	write: ({ id, recording, text }: Note) =>
		commands.recordingWrite(id, recording, text),
};
