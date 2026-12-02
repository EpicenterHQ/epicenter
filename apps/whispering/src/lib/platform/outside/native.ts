/**
 * Calls from outside in the desktop app: Rust opens the socket file when
 * this asks and hands each call down one channel, and each line back is one
 * `outside_send` (`outside.rs`).
 */
import { Channel, invoke } from '@tauri-apps/api/core';
import type { Outside } from './outside';

/** What Rust sends: a caller's request line, or word that a caller left. */
type FromRust =
	| { kind: 'call'; id: number; line: string }
	| { kind: 'closed'; id: number };

export const nativeOutside: Outside = {
	listen(answer, failed) {
		/** How to tell each call under way that its caller left. */
		const leaving = new Map<number, AbortController>();
		const events = new Channel<FromRust>((event) => {
			if (event.kind === 'closed') return leaving.get(event.id)?.abort();
			const { id, line } = event;
			const left = new AbortController();
			leaving.set(id, left);
			// One after another, so the lines arrive in the order they were sent.
			let sent: Promise<unknown> = Promise.resolve();
			const send = (line: string, last: boolean) => {
				sent = sent
					.then(() => invoke('outside_send', { id, line, last }))
					.catch(() => {});
			};
			void answer(line, {
				update: (line) => send(line, false),
				signal: left.signal,
			}).then((line) => {
				leaving.delete(id);
				send(line, true);
			});
		});
		const listening = invoke('outside_listen', { events }).catch(
			(error: unknown) => failed(String(error)),
		);
		// Rust stops only the channel that listens now, so a stop that
		// arrives after a newer listen does nothing.
		return () =>
			void listening.then(() => invoke('outside_stop', { page: events.id }));
	},
};
