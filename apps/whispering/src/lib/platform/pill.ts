/**
 * The floating pill's window: its own small window that floats over every
 * app and never takes focus. It hears the microphone and the latest
 * outcome from Rust, as the main window does (`dictation.svelte.ts`), and
 * presses the microphone itself. The main window sends it nothing; a click
 * on the pill asks the main window to come forward.
 *
 * ```txt
 *  Rust ── `microphone`, `outcome` ──▶ pill/+page.svelte
 *       ◀── microphone_press ───────── Stop, Cancel
 *       ◀── setShown ───────────────── shows or hides the window
 *  main window ◀── onShow ── show(href) ◀── a click on the pill
 * ```
 */
import { invoke } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';

const MAIN = 'main';
const SHOW = 'pill-show';

export const pill = {
	/** In the pill: open Whispering's main window at `href`. */
	show(href: string) {
		void emitTo<string>(MAIN, SHOW, href);
	},
	/**
	 * In the main window: come forward when the pill is clicked, then hand
	 * over where to go. Listens until the returned function is called.
	 */
	onShow(handle: (href: string) => void) {
		const listening = listen<string>(SHOW, async ({ payload }) => {
			const window = getCurrentWindow();
			await window.unminimize();
			await window.show();
			await window.setFocus();
			handle(payload);
		});
		return () => void listening.then((stop) => stop());
	},
	setShown(shown: boolean) {
		void invoke('pill_show', { shown });
	},
};
