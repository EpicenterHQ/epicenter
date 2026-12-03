/**
 * Calls from outside the window: the `whispering` command in a terminal
 * reaches the page through a socket file the desktop app opens
 * (`outside.rs`). A browser tab has no such way in.
 *
 * One call is one request line in and one line out, the answer. This
 * contract moves the lines; what they say is the runner's (`run.ts`).
 */

export type Outside = {
	/**
	 * Take calls for as long as this page lasts: each caller's request line
	 * goes to `answer`, and the line it resolves to goes back as the call's
	 * answer. `answer` must not reject, and it is not told when its caller
	 * leaves. `failed` hears why, when this place could not start listening.
	 */
	listen(
		answer: (request: string) => Promise<string>,
		failed: (why: string) => void,
	): void;
};
