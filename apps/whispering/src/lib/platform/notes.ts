/**
 * A recording's note, `recordings/<id>.md`, as the page sees it. Rust reads
 * and writes every note (`recordings.rs`, `worker.rs`) and holds the one
 * definition of its front matter; these are the generated types, as a note
 * reads.
 */
import type { Ended, Recording_Serialize } from './bindings.gen.ts';

// A read of one of these fields returns undefined when its status omits it.
type ReadableRecording<T> = T extends Recording_Serialize
	? T & {
			[Field in Exclude<'original' | 'problem' | 'reason', keyof T>]?: never;
		}
	: never;

/** A note's front matter: what became of the recording, by `status`. */
export type Recording = ReadableRecording<Recording_Serialize>;

/**
 * The problems that say the microphone ended the recording on its own.
 * A recording that was pasted, copied or kept can carry one.
 */
export type EndedProblem = Ended;
