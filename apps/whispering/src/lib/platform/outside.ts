/**
 * Calls from outside in the desktop app: Rust opens the socket file when
 * this asks and hands each call down one channel, and each answer back is
 * one `outside_send` (`outside.rs`).
 */
import { Channel, invoke } from '@tauri-apps/api/core';

export const outside = {
	/**
	 * Pass each request line to the runner and send its answer back to Rust.
	 * The runner must resolve even if the request fails or the caller leaves.
	 */
	listen(
		answer: (request: string) => Promise<string>,
		failed: (why: string) => void,
	) {
		const events = new Channel<{ id: number; line: string }>(
			({ id, line }) =>
				void answer(line)
					.then((line) => invoke('outside_send', { id, line }))
					// The caller left, or this page is going: nobody is there to tell.
					.catch(() => {}),
		);
		invoke('outside_listen', { events }).catch((error: unknown) =>
			failed(String(error)),
		);
	},
};
