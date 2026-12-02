/**
 * Calls from outside the window: the `whispering` command in a terminal
 * reaches the page through a socket file the desktop app opens
 * (`outside.rs`). A browser tab has no such way in.
 *
 * One call is one request line in and lines out: updates, then one last
 * line, the answer. This contract moves the lines; what they say is the
 * runner's (`run.ts`).
 */

/** A call under way, as the page that answers it sees its caller. */
export type Caller = {
	/** Send the caller a line before the answer. */
	update(line: string): void;
	/** Aborts when the caller leaves before the answer. */
	signal: AbortSignal;
};

export type Outside = {
	/**
	 * Take calls until the returned function is called: each caller's
	 * request line goes to `answer`, and the line it resolves to goes back
	 * as the call's last. `answer` must not reject. Calls under way when
	 * listening stops still answer. `failed` hears why, when this place
	 * could not start listening.
	 */
	listen(
		answer: (request: string, caller: Caller) => Promise<string>,
		failed: (why: string) => void,
	): () => void;
};
