/**
 * The floating pill's window and the main window, talking.
 *
 * The pill is its own small window that floats over every app and never
 * takes focus. For now the main window sends it what to show, the
 * microphone as Rust says it is and the latest result, and it sends back
 * what the person pressed.
 *
 * ```txt
 *  main window                         pill window
 *  microphone ─ publish(PillState) ──▶ onState ──▶ pill/+page.svelte
 *            ◀── onAction ── send(PillAction) ◀── Stop, Cancel, click
 *                                      setShown ──▶ Rust shows or hides it
 * ```
 */
import { invoke } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { WindowActionName } from '../actions.ts';
import type { Take } from '../dictation-view.ts';
import type { Outcome } from '../take-result.ts';

/** What the pill shows, as the main window last sent it. */
export type PillState = {
	/** The microphone, with its level while it listens. */
	take: Take;
	/** What became of the latest take; undefined when there is nothing to say. */
	outcome?: Outcome;
};

/** What the person pressed on the pill. */
type PillAction =
	/** The main window runs the Stop or Cancel action. */
	| { kind: 'run'; name: WindowActionName }
	/** Clicked the pill: open Whispering at `href`. */
	| { kind: 'show'; href: string };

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
	onState: (handle: (state: PillState) => void) =>
		hear<PillState>(STATE, handle),
	send(action: PillAction) {
		void emitTo<PillAction>(MAIN, ACTION, action);
	},
	setShown(shown: boolean) {
		void invoke('pill_show', { shown });
	},
};
