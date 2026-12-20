/**
 * Centralized keyboard layer stack for `@epicenter/ui`.
 *
 * One router owns the window's keydown and pointer-click listeners so every
 * primitive (`Dialog`, `Popover`, `Select`, `Sidebar`, `Button`, `IconButton`,
 * `Input`, `Reply`, `Head`, `Page`, `List`, `Thread`, `Feed`, `offerUndo`) and every
 * screen's `useKeyboard` call share one model:
 *
 * - **Overlay scopes** (`Dialog`, `Popover`, `Select`, mobile `Sidebar`): an
 *   open overlay owns its descendants through Svelte context and blocks
 *   everything behind it.
 * - **Priority lanes** (within the active scope, or on the page):
 *   1. `transient` — Live voice recording (`opaque: true`), pending 2-key chords
 *   2. (typing)    — Built-in check: focused text/select fields pass typing
 *                    through, blur on `Esc`, and allow `mod+...` global combos
 *   3. `view`      — Buttons/Inputs with `shortcut`, `Reply` (`1–9`, `i`),
 *                    `Head`/`Page` `back` (`Esc`), `offerUndo` (`z`)
 *   4. `screen`    — Headless navigation (`G` chords, `⌘K`, `K`)
 *   5. `collection` — List and Feed j/k after screen overrides
 *
 * One flat key-string syntax works everywhere:
 *   - `'e'`, `'j'`, `'/'`, `'#'`, `'Space'` — bare single key
 *   - `'g i'`, `'g n'`, `'g 1'`             — prefix-free two-key chord
 *   - `'⌘K'`, `'mod+k'`, `'⌘Enter'`         — modified global combo
 *   - `'Esc'`, `'Escape'`                   — Escape handler for this layer
 */

export type KeyboardLane = 'collection' | 'screen' | 'view' | 'transient';

/** Return `false` to decline handling and let the key fall through to lower layers. */
export type KeyHandler = (event: KeyboardEvent) => unknown;

export type KeyBindings = Record<string, KeyHandler | undefined>;
export type KeyBindingsInput = KeyBindings | false | '' | null | undefined;

export interface KeyboardOptions {
	/** Label a current binding for help. False reserves an unavailable key, undefined yields it. */
	describe?: (key: string) => string | false | undefined;
	/** Stack lane: `'transient'` > (typing) > `'view'` > `'screen'`. Defaults to `'view'`. */
	lane?: KeyboardLane;
	/** Layer is active only while this returns true (defaults to always active). */
	when?: () => boolean;
	/** When true, keys stop at this layer and never fall through below it. */
	opaque?: boolean;
}

export type ParsedKey =
	| { kind: 'escape' }
	| { kind: 'global'; combo: string }
	| { kind: 'chord'; prefix: string; key: string }
	| { kind: 'bare'; key: string };

const LANE_RANK: Record<KeyboardLane, number> = {
	collection: 0,
	screen: 1,
	view: 2,
	transient: 3,
};

const NON_TEXT_INPUT_TYPES = new Set([
	'button',
	'checkbox',
	'color',
	'file',
	'hidden',
	'image',
	'radio',
	'range',
	'reset',
	'submit',
]);

const REPEATABLE_KEYS = new Set([
	'j',
	'k',
	'd',
	'u',
	'arrowdown',
	'arrowup',
	'arrowleft',
	'arrowright',
]);

const MODIFIER_ONLY_KEYS = new Set([
	'Shift',
	'Control',
	'Meta',
	'Alt',
	'AltGraph',
	'CapsLock',
]);

/** Normalize one key token (`'Space'` -> `' '`, `'Esc'` -> `'escape'`, `'E'` -> `'e'`). */
function normalizeToken(raw: string): string {
	if (raw === ' ') return ' ';
	const lower = raw.trim().toLowerCase();
	if (lower === 'space' || lower === 'spacebar') return ' ';
	if (lower === 'esc') return 'escape';
	if (lower === 'return' || lower === '↵') return 'enter';
	return lower;
}

/**
 * Parse a flat binding key (`'e'`, `'g n'`, `'⌘K'`, `'mod+enter'`, `'Esc'`, `'Space'`)
 * into its dispatch kind so every component and screen uses one syntax.
 */
export function parseBindingKey(raw: string): ParsedKey | null {
	if (raw === ' ') return { kind: 'bare', key: ' ' };
	const trimmed = raw.trim();
	if (!trimmed) return null;

	// Normalize Mac glyph prefixes (`⌘K` -> `mod+k`, `⌘⇧K` -> `mod+shift+k`, `⌘Enter` -> `mod+enter`).
	const expanded = trimmed
		.replace(/⌘/g, 'mod+')
		.replace(/⇧/g, 'shift+')
		.replace(/\+\+/g, '+');

	// Space-separated two-key chord (`'g n'`, `'G 1'`, `'g i'`).
	const [chordPrefix, chordKey, extraChord] = expanded.split(/\s+/);
	if (
		chordPrefix &&
		chordKey &&
		extraChord === undefined &&
		!expanded.includes('+')
	) {
		return {
			kind: 'chord',
			prefix: normalizeToken(chordPrefix),
			key: normalizeToken(chordKey),
		};
	}

	// Modified global combo (`'mod+k'`, `'ctrl+enter'`, `'meta+1'`, `'mod+shift+k'`).
	if (expanded.includes('+')) {
		const parts = expanded
			.split('+')
			.map((p) => p.trim())
			.filter(Boolean);
		const last = parts.pop();
		if (!last) return null;
		const mods = new Set(parts.map((m) => m.toLowerCase()));
		const hasMod =
			mods.has('mod') ||
			mods.has('meta') ||
			mods.has('cmd') ||
			mods.has('command') ||
			mods.has('ctrl') ||
			mods.has('control');
		const hasShift = mods.has('shift');
		const key = normalizeToken(last);
		if (hasMod) {
			return {
				kind: 'global',
				combo:
					hasShift && /^[a-z]$/.test(key) ? `mod+shift+${key}` : `mod+${key}`,
			};
		}
		if (hasShift && /^[a-z]$/.test(key)) {
			return { kind: 'bare', key: `shift+${key}` };
		}
		return { kind: 'bare', key };
	}

	const key = normalizeToken(expanded);
	if (key === 'escape') return { kind: 'escape' };
	return { kind: 'bare', key };
}

/** Show the key the current platform uses for a mod binding. */
export function formatShortcut(
	raw: string,
	apple = typeof navigator !== 'undefined' &&
		/Mac|iPhone|iPad|iPod/.test(navigator.platform),
): string {
	const parsed = parseBindingKey(raw);
	if (!parsed) return raw;
	function key(token: string): string {
		if (token === ' ') return 'Space';
		if (token === 'escape') return 'Esc';
		if (token.startsWith('shift+'))
			return (apple ? '⇧' : 'Shift+') + key(token.slice(6));
		return token.charAt(0).toUpperCase() + token.slice(1);
	}
	switch (parsed.kind) {
		case 'escape':
			return 'Esc';
		case 'chord':
			return `${key(parsed.prefix)} ${key(parsed.key)}`;
		case 'global':
			return (apple ? '⌘' : 'Ctrl+') + key(parsed.combo.slice(4));
		case 'bare':
			return key(parsed.key);
	}
}

/** Convert a human shortcut string into a valid `aria-keyshortcuts` value. */
export function ariaKeyShortcut(raw: string): string {
	const parsed = parseBindingKey(raw);
	if (!parsed) return raw;
	if (parsed.kind === 'escape') return 'Escape';
	if (parsed.kind === 'chord') return `${parsed.prefix} ${parsed.key}`;
	if (parsed.kind === 'global') {
		const rest = parsed.combo.replace(/^mod\+/, '');
		const pretty =
			rest === 'enter' ? 'Enter' : rest.replace(/^shift\+/, 'Shift+');
		return `Meta+${pretty} Control+${pretty}`;
	}
	return parsed.key === ' ' ? 'Space' : parsed.key;
}

/** Build `'1'`..`'9'` bindings with a prefix (e.g. `'g '` or `'mod+'`) from a 0-based index handler. */
export function digitBindings(
	prefix: string,
	open: (index: number) => unknown,
): KeyBindings {
	const map: KeyBindings = {};
	for (let i = 0; i < 9; i++) {
		map[`${prefix}${i + 1}`] = () => open(i);
	}
	return map;
}

/** True when `el` is rendered and visible so its `shortcut` can fire. */
export function isVisibleControl(el: HTMLElement | null | undefined): boolean {
	if (!el) return false;
	if (
		typeof el.getClientRects === 'function' &&
		el.getClientRects().length === 0
	) {
		return false;
	}
	if (
		typeof el.checkVisibility === 'function' &&
		!el.checkVisibility({ visibilityProperty: true })
	) {
		return false;
	}
	return true;
}

/** True during IME composition (including WebKit's keyCode 229 workaround). */
function isImeEvent(
	event: Pick<KeyboardEvent, 'isComposing' | 'keyCode'>,
): boolean {
	return Boolean(event.isComposing || event.keyCode === 229);
}

/**
 * True when `target` is an editable text-entry field where typing must pass through.
 * Excludes radios, checkboxes, buttons, and read-only textareas (such as the reply box
 * while a voice recording runs).
 */
export function isTypingTarget(target: EventTarget | null): boolean {
	if (!(target instanceof Element)) return false;
	const field = target.closest(
		'textarea, input, [contenteditable], [role="textbox"], [role="combobox"], [role="searchbox"]',
	);
	if (!field) return false;
	const tag = field.tagName.toLowerCase();
	if (tag === 'textarea') {
		const el = field as HTMLTextAreaElement;
		return !el.readOnly && !el.disabled;
	}
	if (tag === 'input') {
		const el = field as HTMLInputElement;
		const type = (el.getAttribute('type') ?? 'text').toLowerCase();
		if (NON_TEXT_INPUT_TYPES.has(type)) return false;
		return !el.readOnly && !el.disabled;
	}
	if (field.hasAttribute('contenteditable')) {
		return field.getAttribute('contenteditable') !== 'false';
	}
	return (
		field.getAttribute('aria-readonly') !== 'true' &&
		field.getAttribute('aria-disabled') !== 'true'
	);
}

/** True when `target` is a native `<select>` or listbox widget that owns arrows and typeahead. */
export function isSelectTarget(target: EventTarget | null): boolean {
	if (!(target instanceof Element)) return false;
	return target.closest('select, [role="listbox"]') !== null;
}

/** True when a focused interactive control owns bare `Space` or `Enter`. */
export function isControlTarget(
	target: EventTarget | null,
	key: ' ' | 'enter',
): boolean {
	if (!(target instanceof Element)) return false;
	if (key === ' ') {
		const radio = target.closest('input[type="radio"]');
		if (radio && (radio as HTMLInputElement).checked) return false;
		return (
			target.closest(
				'button, summary, input[type="checkbox"], input[type="radio"], [role="button"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"]',
			) !== null
		);
	}
	return (
		target.closest(
			'button, a[href], summary, [role="button"], [role="link"], [role="tab"]',
		) !== null
	);
}

/** Normalize an incoming KeyboardEvent's key name. */
function normalizeEventKey(event: Pick<KeyboardEvent, 'key'>): string {
	return event.key === ' ' ? ' ' : event.key.toLowerCase();
}

/** Normalize a Meta/Ctrl modified shortcut (`'mod+enter'`, `'mod+1'`..`'mod+9'`, `'mod+shift+k'`). */
function normalizeGlobalCombo(
	event: Pick<
		KeyboardEvent,
		'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'
	>,
): string | null {
	if (!(event.metaKey || event.ctrlKey) || event.altKey) return null;
	// Match the physical number row even on layouts where those keys type symbols.
	const digit = /^Digit([1-9])$/.exec(event.code)?.[1];
	if (digit && !event.shiftKey) return `mod+${digit}`;
	if (MODIFIER_ONLY_KEYS.has(event.key)) return null;
	const key = normalizeEventKey(event);
	return event.shiftKey && /^[a-z]$/.test(key)
		? `mod+shift+${key}`
		: `mod+${key}`;
}

// A command can refresh its callback without changing its identity.
export const commandIds = new WeakMap<KeyHandler, string>();

interface CompiledBindings {
	bare: Map<string, KeyHandler>;
	chords: Map<string, Map<string, KeyHandler>>;
	global: Map<string, KeyHandler>;
	escape?: KeyHandler;
}

function compileBindings(input: KeyBindingsInput): CompiledBindings {
	const bare = new Map<string, KeyHandler>();
	const chords = new Map<string, Map<string, KeyHandler>>();
	const global = new Map<string, KeyHandler>();
	let onEscape: KeyHandler | undefined;

	if (!input) return { bare, chords, global, escape: onEscape };
	for (const [rawKey, handler] of Object.entries(input)) {
		if (!handler) continue;
		const parsed = parseBindingKey(rawKey);
		if (!parsed) continue;
		if (parsed.kind === 'escape') {
			onEscape = handler;
		} else if (parsed.kind === 'global') {
			global.set(parsed.combo, handler);
		} else if (parsed.kind === 'chord') {
			let group = chords.get(parsed.prefix);
			if (!group) {
				group = new Map();
				chords.set(parsed.prefix, group);
			}
			group.set(parsed.key, handler);
		} else {
			bare.set(parsed.key, handler);
		}
	}
	return { bare, chords, global, escape: onEscape };
}

type OverlayScope = { active: boolean };

interface RegisteredEntry {
	id: number;
	scope: OverlayScope | null;
	lane: KeyboardLane;
	opaque: boolean;
	when?: () => boolean;
	describe?: KeyboardOptions['describe'];
	getBindings: () => KeyBindingsInput;
}

export interface Keyboard {
	/** Push a layer onto the stack; returns an unsubscribe function. */
	register(
		bindings: KeyBindingsInput | (() => KeyBindingsInput),
		options?: KeyboardOptions,
	): () => void;
	/** Own registrations in an opaque overlay, independently of their lane or mount order. */
	createOverlayScope(): {
		register: Keyboard['register'];
		/** Activate on open; disposing restores the previously active overlay. */
		activate(): () => void;
		/** True when this overlay is currently the topmost active scope. */
		isTop(): boolean;
	};
	/** Currently armed chord prefix (e.g. `'g'`), or `null` when idle. */
	shortcuts(): { keys: string; label: string }[];
	pendingChord(): string | null;
	subscribeChord(listener: (prefix: string | null) => void): () => void;
	cancelChord(): void;
	/** Capture-phase keydown handler (snapshots overlay scope and resolves armed chords). */
	handleCapture(event: KeyboardEvent): void;
	/** Bubble-phase keydown handler (runs the layer stack). */
	handleBubble(event: KeyboardEvent): void;
	/** Attach listeners to `win` (idempotent). */
	attach(win?: Window, doc?: Document): () => void;
}

function isElementScrollable(el: Element, isRoot: boolean): boolean {
	const html = el as HTMLElement;
	if (
		typeof html.scrollHeight !== 'number' ||
		typeof html.clientHeight !== 'number'
	)
		return false;
	if (html.clientHeight <= 0) return false;
	if (typeof html.clientWidth === 'number' && html.clientWidth <= 0)
		return false;
	if (html.scrollHeight <= html.clientHeight + 2) return false;
	if (isRoot || typeof getComputedStyle !== 'function') return true;
	const overflowY = getComputedStyle(html).overflowY;
	return (
		overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay'
	);
}

function visibleArea(el: HTMLElement): number {
	if (typeof el.getBoundingClientRect === 'function') {
		const rect = el.getBoundingClientRect();
		const vw = typeof window !== 'undefined' ? window.innerWidth : rect.right;
		const vh = typeof window !== 'undefined' ? window.innerHeight : rect.bottom;
		const width = Math.max(
			0,
			Math.min(rect.right, vw) - Math.max(rect.left, 0),
		);
		const height = Math.max(
			0,
			Math.min(rect.bottom, vh) - Math.max(rect.top, 0),
		);
		return width * height;
	}
	return (el.clientWidth || 1) * (el.clientHeight || 1);
}

function isHiddenOrInert(el: Element): boolean {
	if (typeof el.closest !== 'function') return false;
	return (
		el.closest('dialog:not([open]), [aria-hidden="true"], [inert]') !== null
	);
}

function isSecondaryNav(el: Element): boolean {
	if (typeof el.closest !== 'function') return false;
	return (
		el.closest('nav, aside, [data-slot="sidebar"] > .sidebar-column') !== null
	);
}

/**
 * Find the active scrollable container for Vim scrolling (`d`, `u`, `g g`, `Shift+G`).
 * Walks up from the focused target first; when focus is on `body` or a non-scrollable
 * header, picks the largest visible scrollable area (preferring main content over nav
 * sidebars) with zero app-specific CSS selectors.
 */
function findScrollContainer(
	target: EventTarget | null,
	doc: Document | null,
): HTMLElement | null {
	if (!doc) return null;
	const root = (doc.scrollingElement ??
		doc.documentElement) as HTMLElement | null;

	// 1. Walk up from the event target for a scrollable ancestor.
	let cur = target instanceof Element ? target : null;
	while (cur && cur !== doc.body && cur !== doc.documentElement) {
		if (isElementScrollable(cur, false)) return cur as HTMLElement;
		cur = cur.parentElement;
	}

	// 2. When focus is outside any scrollable pane, pick the largest visible scrollable
	// container on screen, preferring primary content over navigation sidebars.
	let bestPrimary: HTMLElement | null = null;
	let bestPrimaryArea = 0;
	let bestSecondary: HTMLElement | null = null;
	let bestSecondaryArea = 0;

	const consider = (el: HTMLElement, isRoot: boolean) => {
		if (!isRoot && isHiddenOrInert(el)) return;
		if (!isElementScrollable(el, isRoot)) return;
		const area = visibleArea(el);
		if (area <= 0) return;
		if (!isRoot && isSecondaryNav(el)) {
			if (area > bestSecondaryArea) {
				bestSecondaryArea = area;
				bestSecondary = el;
			}
		} else if (area > bestPrimaryArea) {
			bestPrimaryArea = area;
			bestPrimary = el;
		}
	};

	const nodes =
		typeof doc.body?.querySelectorAll === 'function'
			? doc.body.querySelectorAll('*')
			: typeof doc.querySelectorAll === 'function'
				? doc.querySelectorAll('*')
				: null;
	if (nodes) {
		for (const node of nodes) {
			const html = node as HTMLElement;
			// Pure integer pre-filter skips 99%+ of elements without touching computed styles.
			if (
				typeof html.scrollHeight !== 'number' ||
				typeof html.clientHeight !== 'number' ||
				html.clientHeight <= 0 ||
				html.scrollHeight <= html.clientHeight + 2
			)
				continue;
			consider(html, false);
		}
	}

	if (root) consider(root, true);

	return bestPrimary ?? bestSecondary;
}

function scrollPage(
	direction: 'down' | 'up' | 'top' | 'bottom',
	event: KeyboardEvent,
	doc: Document | null,
): boolean {
	const el = findScrollContainer(event.target, doc);
	if (!el) return false;
	const reduced =
		typeof matchMedia === 'function' &&
		matchMedia('(prefers-reduced-motion: reduce)').matches;
	const behavior: ScrollBehavior =
		event.repeat || reduced ? 'instant' : 'smooth';
	const step = Math.max(120, Math.round((el.clientHeight || 600) * 0.5));
	if (direction === 'down' && typeof el.scrollBy === 'function') {
		el.scrollBy({ top: step, behavior });
		return true;
	}
	if (direction === 'up' && typeof el.scrollBy === 'function') {
		el.scrollBy({ top: -step, behavior });
		return true;
	}
	if (direction === 'top' && typeof el.scrollTo === 'function') {
		el.scrollTo({ top: 0, behavior });
		return true;
	}
	if (direction === 'bottom' && typeof el.scrollTo === 'function') {
		el.scrollTo({ top: el.scrollHeight, behavior });
		return true;
	}
	return false;
}

// Safari can focus the page or a focusable ancestor instead of the clicked button.
// Remember only this click, including when the click mounts the dialog itself.
let clickedButton: HTMLButtonElement | undefined;
function rememberClick(event: MouseEvent) {
	if (!(event.target instanceof Element)) return;
	clickedButton = event.target.closest('button') ?? undefined;
	if (clickedButton)
		setTimeout(() => {
			clickedButton = undefined;
		}, 0);
}

/** Give Bits UI a return target before its focus scope mounts. */
export function focusDialogOpener() {
	if (!clickedButton) return;
	const active = clickedButton.ownerDocument.activeElement;
	if (active !== clickedButton && active?.contains(clickedButton))
		clickedButton.focus({ preventScroll: true });
}

export function createKeyboard(
	options: { getDocument?: () => Document | null } = {},
): Keyboard & { listen(): () => void } {
	const getDoc =
		options.getDocument ??
		(() => (typeof document !== 'undefined' ? document : null));

	const entries: RegisteredEntry[] = [];
	const captureScopes = new WeakMap<KeyboardEvent, OverlayScope>();
	const activeScopes: OverlayScope[] = [];

	let expiry: ReturnType<typeof setTimeout> | undefined;
	let candidates = new Map<RegisteredEntry, Map<string, string | undefined>>();
	let nextId = 1;
	let chord: string | null = null;
	let chordOwner: RegisteredEntry | null = null;
	const listeners = new Set<(prefix: string | null) => void>();
	let owners = 0;
	let attachedWindow: Window | null = null;
	let detachListeners: (() => void) | null = null;

	function setChord(next: string | null, owner: RegisteredEntry | null = null) {
		chordOwner = owner;
		if (next === chord) return;
		clearTimeout(expiry);
		candidates = new Map();
		if (next !== null) {
			// Freeze the eligible registrations and keys, never stale handlers.
			for (const entry of activeEntries()) {
				if (entry.scope !== topOverlayScope()) continue;
				const group = compileBindings(entry.getBindings()).chords.get(next);
				if (group)
					candidates.set(
						entry,
						new Map(
							Array.from(group, ([key, handler]) => [
								key,
								commandIds.get(handler),
							]),
						),
					);
				if (entry.opaque) break;
			}
			if (!listeners.size) expiry = setTimeout(cancelChord, 1200);
		}
		chord = next;
		for (const listener of listeners) listener(next);
	}

	function cancelChord() {
		setChord(null);
	}

	function activeEntries(): RegisteredEntry[] {
		return entries
			.filter(
				(entry) =>
					(!entry.scope || entry.scope.active) && (!entry.when || entry.when()),
			)
			.sort((a, b) => {
				const diff = LANE_RANK[b.lane] - LANE_RANK[a.lane];
				return diff !== 0 ? diff : b.id - a.id;
			});
	}

	function topOverlayScope(): OverlayScope | null {
		return activeScopes.at(-1) ?? null;
	}

	/** Keep capture-time ownership even if the overlay closes during the target phase. */
	function reachableEntries(event: KeyboardEvent): RegisteredEntry[] {
		const scope = captureScopes.get(event);
		const sorted = activeEntries();
		return scope ? sorted.filter((entry) => entry.scope === scope) : sorted;
	}

	function handleCapture(event: KeyboardEvent) {
		const topScope = topOverlayScope();
		if (topScope !== null) captureScopes.set(event, topScope);
		else captureScopes.delete(event);

		if (chord === null) return;
		// A prefix belongs to the interaction that started it. Let Tab move focus.
		if (
			event.key === 'Tab' ||
			(chordOwner?.scope ?? null) !== topScope ||
			(chordOwner?.when && !chordOwner.when())
		) {
			setChord(null);
			return;
		}
		if (isImeEvent(event)) return;
		// Focus moving into a text/select field cancels any armed chord and lets typing pass through.
		if (isTypingTarget(event.target) || isSelectTarget(event.target)) {
			setChord(null);
			return;
		}
		if (MODIFIER_ONLY_KEYS.has(event.key)) return;
		if (event.metaKey || event.ctrlKey || event.altKey) {
			setChord(null);
			return;
		}
		if (event.repeat) {
			event.preventDefault();
			return;
		}
		if (event.key === 'Escape') {
			setChord(null);
			event.preventDefault();
			return;
		}

		const prefix = chord;
		const eligible = candidates;
		setChord(null);
		const key = normalizeEventKey(event);
		let blockedByOpaque = false;
		for (const entry of reachableEntries(event)) {
			const compiled = compileBindings(entry.getBindings());
			const keys = eligible.get(entry);
			const handler = compiled.chords.get(prefix)?.get(key);
			if (
				keys?.has(key) &&
				(!handler || keys.get(key) !== commandIds.get(handler))
			) {
				event.preventDefault();
				return;
			}
			if (keys?.has(key) && handler && handler(event) !== false) {
				event.preventDefault();
				return;
			}
			if (entry.opaque) {
				blockedByOpaque = true;
				break;
			}
		}
		// Built-in Vim `g g` scrolls to the top when no layer overrode it.
		if (
			!blockedByOpaque &&
			!captureScopes.has(event) &&
			prefix === 'g' &&
			key === 'g'
		) {
			scrollPage('top', event, getDoc());
		}
		// Unmatched second key cancels the chord without leaking as a stray bare action.
		event.preventDefault();
	}

	function handleBubble(event: KeyboardEvent) {
		if (event.defaultPrevented || isImeEvent(event)) return;

		const target = event.target;
		const typing = isTypingTarget(target);
		const selecting = !typing && isSelectTarget(target);
		const layers = reachableEntries(event);

		// 1. Escape ladder: overlay/transient -> blur focused field -> view/screen.
		if (
			event.key === 'Escape' &&
			!event.metaKey &&
			!event.ctrlKey &&
			!event.altKey
		) {
			if (event.repeat) return;
			// An overlay gets first refusal, including view/screen descendants of a text field.
			// Leave unhandled Escape to the overlay's native dismissal, without blurring first.
			if (captureScopes.has(event)) {
				for (const entry of layers) {
					const handler = compileBindings(entry.getBindings()).escape;
					if (handler && handler(event) !== false) {
						event.preventDefault();
						return;
					}
					if (entry.opaque) return;
				}
				return;
			}
			for (const entry of layers) {
				if (LANE_RANK[entry.lane] < LANE_RANK.transient) break;
				const compiled = compileBindings(entry.getBindings());
				if (compiled.escape && compiled.escape(event) !== false) {
					event.preventDefault();
					return;
				}
				if (entry.opaque) return;
			}
			if (typing || selecting) {
				if (target instanceof HTMLElement) target.blur();
				event.preventDefault();
				return;
			}
			for (const entry of layers) {
				if (LANE_RANK[entry.lane] >= LANE_RANK.transient) continue;
				const compiled = compileBindings(entry.getBindings());
				if (compiled.escape && compiled.escape(event) !== false) {
					event.preventDefault();
					return;
				}
				if (entry.opaque) return;
			}
			return;
		}

		// 2. Modified global shortcuts (`mod+k`, `mod+enter`, `mod+1`–`9`) punch through typing.
		if (event.metaKey || event.ctrlKey) {
			const combo = normalizeGlobalCombo(event);
			if (!combo) return;
			for (const entry of layers) {
				const compiled = compileBindings(entry.getBindings());
				const handler = compiled.global.get(combo);
				if (!handler) {
					if (entry.opaque) break;
					continue;
				}
				if (event.repeat) {
					event.preventDefault();
					return;
				}
				if (handler(event) !== false) {
					event.preventDefault();
					return;
				}
				if (entry.opaque) break;
			}
			return;
		}

		if (event.altKey || typing || selecting) return;

		if (MODIFIER_ONLY_KEYS.has(event.key)) return;
		const key = normalizeEventKey(event);
		const lookupKey =
			event.shiftKey && /^[a-z]$/.test(key) ? `shift+${key}` : key;
		const isControlKey = lookupKey === ' ' || lookupKey === 'enter';

		let blockedByOpaque = false;
		for (const entry of layers) {
			const overridesControls = LANE_RANK[entry.lane] >= LANE_RANK.transient;
			if (
				isControlKey &&
				!overridesControls &&
				isControlTarget(target, lookupKey)
			) {
				if (entry.opaque) {
					blockedByOpaque = true;
					break;
				}
				continue;
			}

			const compiled = compileBindings(entry.getBindings());

			// Prefix-free chord arming.
			const chordGroup = compiled.chords.get(lookupKey);
			if (chordGroup && chordGroup.size > 0) {
				if (!event.repeat) setChord(lookupKey, entry);
				event.preventDefault();
				return;
			}

			const handler = compiled.bare.get(lookupKey);
			if (handler) {
				if (event.repeat && !REPEATABLE_KEYS.has(lookupKey)) {
					event.preventDefault();
					return;
				}
				if (handler(event) !== false) {
					event.preventDefault();
					return;
				}
			}

			if (entry.opaque) {
				blockedByOpaque = true;
				break;
			}
		}

		// Built-in Vim scrolling fallback (`d` / `u` half-page, `g g` top, `Shift+G` bottom)
		// below all screen layers so any screen may override them.
		if (!blockedByOpaque && !captureScopes.has(event)) {
			if (lookupKey === 'g') {
				// Only arm built-in `g` when there is actually something scrollable on screen.
				if (!findScrollContainer(event.target, getDoc())) return;
				if (!event.repeat) setChord('g', null);
				event.preventDefault();
				return;
			}
			if (lookupKey === 'd' && scrollPage('down', event, getDoc())) {
				event.preventDefault();
				return;
			}
			if (lookupKey === 'u' && scrollPage('up', event, getDoc())) {
				event.preventDefault();
				return;
			}
			if (
				lookupKey === 'shift+g' &&
				!event.repeat &&
				scrollPage('bottom', event, getDoc())
			) {
				event.preventDefault();
			}
		}
	}

	function blurClickedButton(event: MouseEvent, doc: Document | null) {
		if (!doc || event.detail <= 0 || topOverlayScope() !== null) return;
		const active = doc.activeElement;
		if (!(active instanceof HTMLButtonElement)) return;
		if (event.target instanceof Node && active.contains(event.target)) {
			active.blur();
		}
	}

	function attach(
		win: Window | undefined = typeof window !== 'undefined'
			? window
			: undefined,
		doc?: Document,
	): () => void {
		if (!win) return () => {};
		if (attachedWindow === win && detachListeners) return detachListeners;
		detachListeners?.();
		const targetDoc = doc ?? win.document;
		const onClick = (event: MouseEvent) => blurClickedButton(event, targetDoc);
		win.addEventListener('keydown', handleCapture, true);
		win.addEventListener('keydown', handleBubble, false);
		win.addEventListener('click', rememberClick, true);
		win.addEventListener('click', onClick, false);
		win.addEventListener('pointerdown', cancelChord, true);
		win.addEventListener('blur', cancelChord);
		attachedWindow = win;
		detachListeners = () => {
			win.removeEventListener('keydown', handleCapture, true);
			win.removeEventListener('keydown', handleBubble, false);
			win.removeEventListener('click', rememberClick, true);
			win.removeEventListener('click', onClick, false);
			win.removeEventListener('pointerdown', cancelChord, true);
			win.removeEventListener('blur', cancelChord);
			attachedWindow = null;
			detachListeners = null;
			setChord(null);
		};
		return detachListeners;
	}

	// A screen can need scrolling and pointer blur even without a single shortcut.
	// Share the window listeners until the last screen, binding or overlay goes away.
	function listen() {
		if (!attachedWindow && typeof window !== 'undefined')
			attach(window, getDoc() ?? undefined);
		owners++;
		let disposed = false;
		return () => {
			if (disposed) return;
			disposed = true;
			if (--owners === 0) detachListeners?.();
		};
	}

	function registerEntry(
		bindings: KeyBindingsInput | (() => KeyBindingsInput),
		opts: KeyboardOptions,
		scope: OverlayScope | null,
	): () => void {
		const entry: RegisteredEntry = {
			id: nextId++,
			scope,
			lane: opts.lane ?? 'view',
			opaque: opts.opaque ?? false,
			when: opts.when,
			describe: opts.describe,
			getBindings: typeof bindings === 'function' ? bindings : () => bindings,
		};
		entries.push(entry);
		// Scoped bindings may outlive their overlay. Only its open lifetime owns listeners.
		const release = scope ? undefined : listen();
		return () => {
			if (chordOwner === entry) setChord(null);
			const index = entries.indexOf(entry);
			if (index !== -1) entries.splice(index, 1);
			release?.();
		};
	}

	function createOverlayScope(): ReturnType<Keyboard['createOverlayScope']> {
		const scope: OverlayScope = { active: false };
		return {
			register: (bindings, opts = {}) => registerEntry(bindings, opts, scope),
			isTop: () => activeScopes.at(-1) === scope,
			activate() {
				if (scope.active)
					throw new Error('Keyboard overlay scope is already active');
				setChord(null);
				scope.active = true;
				activeScopes.push(scope);
				const release = listen();
				let disposed = false;
				return () => {
					if (disposed) return;
					disposed = true;
					if (activeScopes.at(-1) === scope) setChord(null);
					scope.active = false;
					const index = activeScopes.indexOf(scope);
					if (index !== -1) activeScopes.splice(index, 1);
					release();
				};
			},
		};
	}

	return {
		register: (bindings, opts = {}) => registerEntry(bindings, opts, null),
		createOverlayScope,
		shortcuts() {
			const scope = topOverlayScope();
			const result: { keys: string; label: string }[] = [];
			const seen = new Set<string>();
			function add(keys: string, label: string | false | undefined) {
				const id = JSON.stringify(parseBindingKey(keys));
				if (label === undefined || seen.has(id)) return;
				seen.add(id);
				if (label) result.push({ keys, label });
			}
			for (const entry of activeEntries()) {
				if (entry.scope !== scope) continue;
				for (const [key, action] of Object.entries(entry.getBindings() || {})) {
					if (action) add(key, entry.describe?.(key));
				}
				if (entry.opaque) return result;
			}
			const doc = getDoc();
			if (doc?.activeElement?.matches('.row-button, .post-link'))
				add('Enter', 'Open current item');
			if (!scope && doc && findScrollContainer(doc.activeElement, doc)) {
				add('d', 'Down half a page');
				add('u', 'Up half a page');
				add('g g', 'Top');
				add('Shift+G', 'Bottom');
			}
			return result;
		},
		pendingChord: () => chord,
		cancelChord,
		subscribeChord(listener) {
			listeners.add(listener);
			listener(chord);
			return () => {
				listeners.delete(listener);
				if (!listeners.size) cancelChord();
			};
		},
		handleCapture,
		handleBubble,
		attach,
		listen,
	};
}

/** The default shared keyboard stack for mounted screens and shortcuts. */
export const defaultKeyboard = createKeyboard();
