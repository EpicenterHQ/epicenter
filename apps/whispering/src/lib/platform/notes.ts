/**
 * A recording's note, `recordings/<id>.md`, as the page sees it. Rust reads
 * and writes every note (`recordings.rs`, `worker.rs`) and holds the one
 * definition of its front matter; these are the generated types, as a note
 * reads.
 */
import type { KeptProblem, Recording_Serialize } from './bindings.gen.ts';

/** A note's front matter: what became of the recording, by `status`. */
export type Recording = Recording_Serialize;

/**
 * The problems that say the microphone ended the recording on its own.
 * A recording that was pasted, copied or kept can carry one.
 */
export type EndedProblem = Exclude<
	KeptProblem,
	'NoSpeech' | 'NoTranscriber' | 'Interrupted'
>;
