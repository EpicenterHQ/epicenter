/**
 * Which global shortcuts are held now, for any screen: what could not be
 * held and why, and a pause while a new shortcut is being read from the
 * keyboard, so pressing the old one does not start a take.
 *
 * The main window's layout calls `apply` whenever the settings' shortcuts
 * change; the Shortcuts page reads `problem` and pauses.
 */
import { commands, type ShortcutName } from './bindings.gen.ts';
import { isMac, sameShortcut } from './shortcut';

const NONE: Record<ShortcutName, string> = {
	toggle: '',
	hold: '',
	cancel: '',
};

let problems = $state<Partial<Record<ShortcutName, string>>>({});
let paused = $state(false);

export const shortcutHolds = {
	/** Why the shortcut `name` is not held, or undefined when it is, or is off. */
	problem: (name: ShortcutName) => problems[name],
	paused: () => paused,
	/** Let every shortcut go while `on`, so a key press can be read as a new one. */
	pause(on: boolean) {
		paused = on;
	},
	/** Hold `keys`, or nothing while paused, and keep what could not be held. */
	async apply(keys: Record<ShortcutName, string>) {
		const { toggle, hold, cancel } = keys;
		const duplicate = toggle && hold && sameShortcut(toggle, hold, isMac());
		const wanted = paused
			? NONE
			: { toggle, hold: duplicate ? '' : hold, cancel };
		const unheld = await commands.shortcutsSet(wanted).then(
			({ data }) => data ?? {},
			() => ({}),
		);
		problems = duplicate
			? { ...unheld, hold: 'Start and stop already uses these keys.' }
			: unheld;
	},
};
