/**
 * The floating pill's window and the main window, talking.
 *
 * The pill is its own small window that floats over every app and never
 * takes focus. It hears the microphone from Rust itself, as every window
 * does. The main window sends the latest take's outcome.
 * It sends back what the person pressed.
 *
 * ```txt
 *  Rust ──────── `microphone` ───────▶ onMicrophone ─┐
 *  main window                                       ▼
 *  the result ── publish(outcome) ───▶ onOutcome ▶ pill/+page.svelte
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

/** What the pill sends to the main window. */
type PillAction =
	/** The main window runs the Stop or Cancel action. */
	| { kind: 'run'; name: WindowActionName }
	/** Clicked the pill: open Whispering at `href`. */
	| { kind: 'show'; href: string }
	/** The pill's page is listening now and needs the latest outcome. */
	| { kind: 'ready' };

const MAIN = 'main';
const PILL = 'pill';
const OUTCOME = 'pill-outcome';
const ACTION = 'pill-action';

/** Listen for `event` until the returned function is called, even if that is before listening starts. */
function hear<T>(event: string, handle: (payload: T) => void): () => void {
	const listening = listen<T>(event, ({ payload }) => handle(payload));
	return () => void listening.then((stop) => stop());
}

export const pill = {
	publish(outcome: Outcome | undefined) {
		void emitTo<Outcome | null>(PILL, OUTCOME, outcome ?? null);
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
	 * Ask for the latest outcome after subscribing so a page that loads
	 * late can recover an outcome the main window already sent.
	 */
	onOutcome(handle: (outcome: Outcome | null) => void) {
		const listening = listen<Outcome | null>(OUTCOME, ({ payload }) =>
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
