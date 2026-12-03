/**
 * The floating pill's window and the main window, talking.
 *
 * Dictation runs in the main window. The pill is its own small window that
 * floats over every app and never takes focus, so it cannot read dictation
 * directly: the main window sends it what to show, and it sends back what
 * the person pressed.
 *
 * ```txt
 *  main window                         pill window
 *  dictation ── publish(PillState) ──▶ onState ──▶ Pill.svelte
 *            ◀── onAction ── send(PillAction) ◀── Stop, Cancel, click
 *                                      setShown ──▶ Rust shows or hides it
 * ```
 */
import { invoke } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { WindowActionName } from '../actions.ts';
import type { Keys, Outcome, Take } from '../dictation-view.ts';

/** What the pill shows, as the main window last sent it. */
export type PillState = {
	take: Take;
	outcome: Outcome;
	level: number;
	silent: boolean;
	keys: Keys;
	/** Whether the outcome's recording is with the cleanup model now. */
	cleaning: boolean;
};

/** What the person pressed on the pill. */
export type PillAction =
	/** The main window runs the Stop or Cancel action. */
	| { kind: 'run'; name: WindowActionName }
	/** Cleared what became of the latest take. */
	| { kind: 'dismiss' }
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
