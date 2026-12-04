/**
 * The floating pill's window and the main window, talking.
 *
 * The pill is its own small window that floats over every app and never
 * takes focus. It hears the microphone from Rust itself, as every window
 * does. The main window sends it only what it cannot read: whether the
 * pill is turned on, and the latest result, which is a recording's note.
 * It sends back what the person pressed.
 *
 * ```txt
 *  Rust ──────── `microphone` ───────▶ onMicrophone ─┐
 *  main window                                       ▼
 *  the result ── publish(PillState) ─▶ onState ──▶ pill/+page.svelte
 *            ◀── onAction ── send(PillAction) ◀── Stop, Cancel, click
 *                                      setShown ──▶ Rust shows or hides it
 * ```
 */
import { invoke } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { WindowActionName } from '../actions.ts';
import type { Outcome } from '../take-result.ts';
import { MICROPHONE, type Microphone } from './bindings.gen.ts';

/** What the pill shows, as the main window last sent it. */
export type PillState = {
	/** Whether the pill is turned on in the settings. */
	on: boolean;
	/** What became of the latest take; undefined when there is nothing to say. */
	outcome?: Outcome;
};

/** What the person pressed on the pill. */
type PillAction =
	/** The main window runs the Stop or Cancel action. */
	| { kind: 'run'; name: WindowActionName }
	/** Clicked the pill: open Whispering at `href`. */
	| { kind: 'show'; href: string }
	/** The pill's page is listening now: send it the state again. */
	| { kind: 'ready' };

const MAIN = 'main';
const PILL = 'pill';
const STATE = 'pill-state';
const ACTION = 'pill-action';

/** Listen for `event` until the returned function is called, even if that is before listening starts. */
function hear<T>(event: string, handle: (payload: T) => void): () => void {
	const listening = listen<T>(event, ({ payload }) => handle(payload));
	return () => void listening.then((stop) => stop());
}

export const pill = {
	publish(state: PillState) {
		void emitTo<PillState>(PILL, STATE, state);
	},
	onAction(handle: (action: PillAction) => void) {
		return hear<PillAction>(ACTION, async (action) => {
			if (action.kind === 'show') {
				const window = getCurrentWindow();
				await window.unminimize();
				await window.show();
				await window.setFocus();
			}
			handle(action);
		});
	},
	/**
	 * Hear the state the main window sends, and ask for it once listening:
	 * the main window sends it only when it changes, which may have been
	 * before this page was there to hear.
	 */
	onState(handle: (state: PillState) => void) {
		const listening = listen<PillState>(STATE, ({ payload }) =>
			handle(payload),
		);
		void listening.then(() => pill.send({ kind: 'ready' }));
		return () => void listening.then((stop) => stop());
	},
	/** Every change of the microphone, from Rust, with its level while it listens. */
	onMicrophone: (handle: (microphone: Microphone) => void) =>
		hear<Microphone>(MICROPHONE, handle),
	send(action: PillAction) {
		void emitTo<PillAction>(MAIN, ACTION, action);
	},
	setShown(shown: boolean) {
		void invoke('pill_show', { shown });
	},
};
