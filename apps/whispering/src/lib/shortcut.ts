/**
 * Pure rules for a shortcut's keys: writing them from a key press, as the
 * desktop app's shortcut parser reads them, and showing them to a person.
 *
 * ```txt
 * a key press           →  'Command+Shift+KeyD'  →  '⌘⇧D'  (or 'Win+Shift+D')
 * settings.json default →  'CommandOrControl+Shift+Semicolon'  →  '⌘⇧;'
 * ```
 */

/** The parts of a `KeyboardEvent` a shortcut is read from. */
type Press = Pick<
	KeyboardEvent,
	'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'
>;

const MODIFIERS = ['Control', 'Alt', 'Shift', 'Command', 'CommandOrControl'];
const FUNCTION_KEY = /^F([1-9]|1\d|2[0-4])$/;

/** Keys that type a character: with Shift or Option they still type one (`A`, `é`). */
const TYPES =
	/^(Key[A-Z]|Digit\d|Numpad(\d|Add|Decimal|Divide|Enter|Equal|Multiply|Subtract)|Semicolon|Quote|Comma|Period|Slash|Backslash|Backquote|BracketLeft|BracketRight|Minus|Equal)$/;

/** Other key codes the desktop shortcut parser reads. Escape leaves the recorder. */
const OTHER_KEY =
	/^(Arrow(Up|Down|Left|Right)|Backspace|CapsLock|Delete|End|Enter|Home|Insert|NumLock|Page(Up|Down)|Pause|PrintScreen|ScrollLock|Space|Tab|AudioVolume(Down|Up|Mute)|Media(Play|Pause|PlayPause|Stop|TrackNext|TrackPrevious))$/;

/** Whether a chord can be recorded and saved, in the spelling the app writes. */
export function isShortcut(keys: string): boolean {
	const parts = keys.split('+');
	const code = parts.pop() ?? '';
	if (
		new Set(parts).size !== parts.length ||
		parts.some((part) => !MODIFIERS.includes(part))
	)
		return false;

	const strong = parts.some((part) =>
		['Control', 'Command', 'CommandOrControl'].includes(part),
	);
	if (TYPES.test(code)) return strong;
	if (FUNCTION_KEY.test(code)) return true;
	return OTHER_KEY.test(code) && (strong || parts.includes('Alt'));
}

/**
 * The shortcut `press` makes, or undefined while it is not one: only
 * modifiers are down, or the keys would be lost to typing in every app. A
 * global shortcut takes its keys from whatever app is in front, so a key
 * that types needs Control or Command, and any other key but a function
 * key needs Control, Command or Option. Shift alone is never enough.
 */
export function shortcutOf(press: Press): string | undefined {
	const modifiers = [
		press.ctrlKey && 'Control',
		press.altKey && 'Alt',
		press.shiftKey && 'Shift',
		press.metaKey && 'Command',
	].filter((modifier) => modifier !== false);
	const keys = [...modifiers, press.code].join('+');
	return isShortcut(keys) ? keys : undefined;
}

/**
 * Whether `a` and `b` are the same keys here, however each is written:
 * `CommandOrControl` is Command on a Mac and Control elsewhere, and the
 * order of modifiers does not matter.
 */
export function sameShortcut(a: string, b: string, mac: boolean): boolean {
	const keys = (shortcut: string) =>
		shortcut
			.split('+')
			.map((part) =>
				part === 'CommandOrControl' ? (mac ? 'Command' : 'Control') : part,
			)
			.sort()
			.join('+');
	return keys(a) === keys(b);
}

const MAC: Record<string, string> = {
	CommandOrControl: '⌘',
	Command: '⌘',
	Control: '⌃',
	Alt: '⌥',
	Shift: '⇧',
};
const OTHER: Record<string, string> = {
	CommandOrControl: 'Ctrl',
	Command: 'Win',
	Control: 'Ctrl',
};
const KEYS: Record<string, string> = {
	Semicolon: ';',
	Quote: "'",
	Comma: ',',
	Period: '.',
	Slash: '/',
	Backslash: '\\',
	Backquote: '`',
	BracketLeft: '[',
	BracketRight: ']',
	Minus: '-',
	Equal: '=',
	ArrowUp: '↑',
	ArrowDown: '↓',
	ArrowLeft: '←',
	ArrowRight: '→',
	Enter: '↩',
	Escape: 'Esc',
};

/** `keys` as a person reads them: `⌘⇧;` on a Mac, `Ctrl+Shift+;` elsewhere. Empty for no shortcut. */
export function shortcutLabel(keys: string, mac: boolean): string {
	if (!keys) return '';
	const parts = keys.split('+').map((part) => {
		const named = (mac ? MAC : OTHER)[part] ?? KEYS[part];
		if (named) return named;
		return part.replace(/^(Key|Digit)(?=.$)/, '');
	});
	// Mac symbols read as one cluster; a word such as Space stands apart.
	if (!mac) return parts.join('+');
	return parts.reduce(
		(label, part) => label + (part.length > 1 && label ? ` ${part}` : part),
		'',
	);
}

/** Whether this is a Mac, which writes shortcuts as symbols. */
export const isMac = () =>
	typeof navigator !== 'undefined' &&
	/Mac|iPhone|iPad/.test(navigator.platform);
