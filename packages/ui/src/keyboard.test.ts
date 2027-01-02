import { afterAll, afterEach, describe, expect, test } from 'bun:test';

import {
	type Command,
	commandBindings,
	type IdentifiedCommand,
	runCommand,
} from './commands.js';
import {
	ariaKeyShortcut,
	createKeyboard,
	digitBindings,
	formatShortcut,
	isControlTarget,
	isTypingTarget,
	isVisibleControl,
	parseBindingKey,
} from './keyboard.js';

class FakeElement {
	tagName: string;
	attrs: Record<string, string>;
	parent: FakeElement | null = null;
	readOnly = false;
	disabled = false;
	checked = false;
	blurred = false;

	constructor(tag: string, attrs: Record<string, string> = {}) {
		this.tagName = tag.toUpperCase();
		this.attrs = attrs;
	}

	getAttribute(name: string): string | null {
		return this.attrs[name] ?? null;
	}

	hasAttribute(name: string): boolean {
		return name in this.attrs;
	}

	matches(selector: string): boolean {
		return selector.split(',').some((part) => {
			const s = part.trim();
			if (s === this.tagName.toLowerCase()) return true;
			const tagAttr = /^([a-z]+)\[([^=\]]+)="([^"]+)"\]$/.exec(s);
			if (tagAttr?.[1] && tagAttr[2] && tagAttr[3]) {
				return (
					this.tagName.toLowerCase() === tagAttr[1] &&
					(this.getAttribute(tagAttr[2]) ?? '').toLowerCase() ===
						tagAttr[3].toLowerCase()
				);
			}
			const tagHasAttr = /^([a-z]+)\[([^=\]]+)\]$/.exec(s);
			if (tagHasAttr?.[1] && tagHasAttr[2]) {
				return (
					this.tagName.toLowerCase() === tagHasAttr[1] &&
					this.hasAttribute(tagHasAttr[2])
				);
			}
			const attrEq = /^\[([^=\]]+)="([^"]+)"\]$/.exec(s);
			if (attrEq?.[1]) return this.getAttribute(attrEq[1]) === attrEq[2];
			const hasAttr = /^\[([^=\]]+)\]$/.exec(s);
			if (hasAttr?.[1]) return this.hasAttribute(hasAttr[1]);
			return false;
		});
	}

	closest(selector: string): FakeElement | null {
		let cur: FakeElement | null = this;
		while (cur) {
			if (cur.matches(selector)) return cur;
			cur = cur.parent;
		}
		return null;
	}

	blur() {
		this.blurred = true;
	}
}

const prevGlobals = {
	Element: globalThis.Element,
	HTMLElement: globalThis.HTMLElement,
};

(globalThis as Record<string, unknown>).Element = FakeElement;
(globalThis as Record<string, unknown>).HTMLElement = FakeElement;

function makeEvent(init: {
	key: string;
	code?: string;
	target?: FakeElement | null;
	metaKey?: boolean;
	ctrlKey?: boolean;
	altKey?: boolean;
	shiftKey?: boolean;
	repeat?: boolean;
	isComposing?: boolean;
	keyCode?: number;
	defaultPrevented?: boolean;
}) {
	const ev = {
		key: init.key,
		code:
			init.code ??
			(init.key.length === 1 && /[1-9]/.test(init.key)
				? `Digit${init.key}`
				: ''),
		target: init.target ?? new FakeElement('body'),
		metaKey: init.metaKey ?? false,
		ctrlKey: init.ctrlKey ?? false,
		altKey: init.altKey ?? false,
		shiftKey: init.shiftKey ?? false,
		repeat: init.repeat ?? false,
		isComposing: init.isComposing ?? false,
		keyCode: init.keyCode ?? 0,
		defaultPrevented: init.defaultPrevented ?? false,
		preventDefault() {
			this.defaultPrevented = true;
		},
	};
	return ev as unknown as KeyboardEvent;
}

function dispatch(
	kb: ReturnType<typeof createKeyboard>,
	event: KeyboardEvent,
	between?: () => void,
) {
	kb.handleCapture(event);
	between?.();
	kb.handleBubble(event);
	return event;
}

describe('keyboard', () => {
	const cleanups: (() => void)[] = [];
	afterEach(() => {
		while (cleanups.length) cleanups.pop()?.();
	});
	afterAll(() => {
		Object.assign(globalThis, prevGlobals);
	});

	test('hints use the same tokens as dispatch, with the local modifier', () => {
		expect(formatShortcut('⌘K', false)).toBe('Ctrl+K');
		expect(formatShortcut('ctrl+shift+k', true)).toBe('⌘⇧K');
		expect(formatShortcut('mod+enter', false)).toBe('Ctrl+Enter');
		expect(formatShortcut('g i')).toBe('G I');
		expect(formatShortcut(' ')).toBe('Space');
		expect(formatShortcut('escape')).toBe('Esc');
		expect(formatShortcut('e')).toBe('E');
	});

	test('a screen rejects duplicate IDs and equivalent keys within one command set', () => {
		const bind = (commands: IdentifiedCommand[]) =>
			commandBindings(commands, () => {});
		const first = { id: 'switch', label: 'Switch', shortcut: '⌘K', run() {} };
		expect(() => bind([first, { ...first, shortcut: 'j' }])).toThrow(
			'Duplicate command',
		);
		expect(() =>
			bind([first, { ...first, id: 'other', shortcut: 'ctrl+k' }]),
		).toThrow('Duplicate shortcut');
		expect(() => bind([{ ...first, shortcut: '' }])).toThrow('Empty shortcut');
		expect(() => bind([{ ...first, shortcut: 'g' }])).toThrow('prefix');
		expect(() =>
			bind([
				{ ...first, shortcut: 'a' },
				{ ...first, id: 'two', shortcut: 'a b' },
			]),
		).toThrow('prefix');
	});

	test('buttons and shortcuts share the live guard, and an unavailable action still owns its key', () => {
		const kb = createKeyboard({ getDocument: () => null });
		const calls: string[] = [];
		const follow = (href: string) => calls.push(href);
		const archive: Command = {
			label: 'Archive',
			shortcut: 'e',
			run: () => calls.push('archive'),
		};
		cleanups.push(
			kb.register({ e: () => calls.push('behind') }, { lane: 'screen' }),
		);
		const unregister = kb.register(commandBindings([archive], follow));
		cleanups.push(unregister);
		const press = () => dispatch(kb, makeEvent({ key: 'e' }));
		runCommand(archive, follow);
		press();
		archive.disabled = true;
		runCommand(archive, follow);
		press();
		archive.disabled = false;
		archive.pending = true;
		runCommand(archive, follow);
		press();
		expect(calls).toEqual(['archive', 'archive']);
		unregister();
		press();
		expect(calls).toEqual(['archive', 'archive', 'behind']);
	});

	test('importing controls leaves the window alone, and the last keyboard owner restores it', async () => {
		const listeners = new Map<string, Set<EventListener>>();
		const win = {
			addEventListener(type: string, fn: EventListener) {
				if (!listeners.has(type)) listeners.set(type, new Set());
				listeners.get(type)!.add(fn);
			},
			removeEventListener(type: string, fn: EventListener) {
				const group = listeners.get(type);
				group?.delete(fn);
				if (!group?.size) listeners.delete(type);
			},
		};
		function press(key: string) {
			const event = makeEvent({ key });
			for (const listener of listeners.get('keydown') ?? []) listener(event);
			return event.defaultPrevented;
		}
		const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
		Object.defineProperty(globalThis, 'window', {
			configurable: true,
			value: win,
		});
		cleanups.push(() => {
			if (previous) Object.defineProperty(globalThis, 'window', previous);
			else Reflect.deleteProperty(globalThis, 'window');
		});

		// Import a fresh module with a browser window already present.
		const url = new URL('./keyboard.ts?browser', import.meta.url);
		const { defaultKeyboard: keyboard }: typeof import('./keyboard.js') =
			await import(url.href);
		const overlay = keyboard.createOverlayScope();
		const calls: string[] = [];
		const removeShortcut = overlay.register({ x: () => calls.push('overlay') });
		expect(listeners.size).toBe(0);

		const unregister = keyboard.register({ x: () => calls.push('page') });
		expect(press('x')).toBe(true);
		const close = overlay.activate();
		expect(press('x')).toBe(true);
		unregister();
		expect(press('x')).toBe(true);
		close();
		expect(listeners.size).toBe(0);
		expect(press('x')).toBe(false);

		// Reopening alone must restore dispatch even with no page binding.
		const closeAgain = overlay.activate();
		expect(press('x')).toBe(true);
		closeAgain();
		removeShortcut();
		expect(listeners.size).toBe(0);
		expect(calls).toEqual(['page', 'overlay', 'overlay', 'overlay']);
	});

	test('a focused button keeps Enter and Space while letter shortcuts still run', () => {
		const keyboard = createKeyboard();
		const target = new FakeElement('button');
		const calls: string[] = [];
		cleanups.push(
			keyboard.register({
				Enter: () => {
					calls.push('open');
				},
				Space: () => {
					calls.push('record');
				},
				j: () => {
					calls.push('next');
				},
			}),
		);
		for (const key of ['Enter', ' ']) {
			expect(
				dispatch(keyboard, makeEvent({ key, target })).defaultPrevented,
			).toBe(false);
		}
		dispatch(keyboard, makeEvent({ key: 'j', target }));
		expect(calls).toEqual(['next']);
	});

	test('a recording shortcut cannot send when Space activates Discard', () => {
		const keyboard = createKeyboard();
		let sends = 0;
		cleanups.push(
			keyboard.register(
				{
					Space: () => {
						sends++;
					},
				},
				{ lane: 'transient', opaque: true },
			),
		);
		const discard = new FakeElement('button');
		expect(
			dispatch(keyboard, makeEvent({ key: ' ', target: discard }))
				.defaultPrevented,
		).toBe(false);
		expect(sends).toBe(0);
		dispatch(
			keyboard,
			makeEvent({ key: ' ', target: new FakeElement('form') }),
		);
		expect(sends).toBe(1);
	});

	test('parses flat key strings into bare, chord, global, and escape', () => {
		expect(parseBindingKey('E')).toEqual({ kind: 'bare', key: 'e' });
		expect(parseBindingKey('Space')).toEqual({ kind: 'bare', key: ' ' });
		expect(parseBindingKey(' ')).toEqual({ kind: 'bare', key: ' ' });
		expect(parseBindingKey('Esc')).toEqual({ kind: 'escape' });
		expect(parseBindingKey('Escape')).toEqual({ kind: 'escape' });
		expect(parseBindingKey('G N')).toEqual({
			kind: 'chord',
			prefix: 'g',
			key: 'n',
		});
		expect(parseBindingKey('g 1')).toEqual({
			kind: 'chord',
			prefix: 'g',
			key: '1',
		});
		expect(parseBindingKey('⌘K')).toEqual({ kind: 'global', combo: 'mod+k' });
		expect(parseBindingKey('mod+enter')).toEqual({
			kind: 'global',
			combo: 'mod+enter',
		});
		expect(parseBindingKey('⌘⇧P')).toEqual({
			kind: 'global',
			combo: 'mod+shift+p',
		});
		expect(ariaKeyShortcut('⌘K')).toBe('Meta+k Control+k');
		expect(ariaKeyShortcut('Esc')).toBe('Escape');
		expect(ariaKeyShortcut('G N')).toBe('g n');
	});

	test('classifies typing targets vs radios, checkboxes, and read-only boxes', () => {
		const textarea = new FakeElement('textarea');
		expect(isTypingTarget(textarea as unknown as EventTarget)).toBe(true);
		textarea.readOnly = true;
		expect(isTypingTarget(textarea as unknown as EventTarget)).toBe(false);

		const radio = new FakeElement('input', { type: 'radio' });
		expect(isTypingTarget(radio as unknown as EventTarget)).toBe(false);
		expect(isControlTarget(radio as unknown as EventTarget, ' ')).toBe(true);
		radio.checked = true;
		expect(isControlTarget(radio as unknown as EventTarget, ' ')).toBe(true);
	});

	test('scope ownership survives early children, late background registrations, nested overlays and reopen', () => {
		const kb = createKeyboard({ getDocument: () => null });
		const lower = kb.createOverlayScope();
		const upper = kb.createOverlayScope();
		const calls: string[] = [];
		cleanups.push(
			kb.register(
				{
					e: () => {
						calls.push('screen');
					},
				},
				{ lane: 'screen' },
			),
		);
		// Children may register before their owner activates, in any lane.
		cleanups.push(
			lower.register({
				e: () => {
					calls.push('lower');
				},
			}),
		);
		cleanups.push(
			upper.register(
				{
					e: () => {
						calls.push('upper');
					},
				},
				{ lane: 'screen' },
			),
		);
		dispatch(kb, makeEvent({ key: 'e' }));
		expect(calls).toEqual(['screen']);
		const closeLower = lower.activate();
		cleanups.push(closeLower);
		dispatch(kb, makeEvent({ key: 'e' }));
		const closeUpper = upper.activate();
		cleanups.push(closeUpper);
		// A changed shortcut in the background re-registers after the upper modal opened.
		cleanups.push(
			lower.register(
				{
					e: () => {
						calls.push('late-lower');
					},
				},
				{ lane: 'transient' },
			),
		);
		dispatch(kb, makeEvent({ key: 'e' }));
		expect(calls).toEqual(['screen', 'lower', 'upper']);
		closeUpper();
		dispatch(kb, makeEvent({ key: 'e' }));
		expect(calls.at(-1)).toBe('late-lower');
		closeLower();
		dispatch(kb, makeEvent({ key: 'e' }));
		expect(calls.at(-1)).toBe('screen');
		cleanups.push(upper.activate());
		cleanups.push(lower.activate());
		dispatch(kb, makeEvent({ key: 'e' }));
		expect(calls.at(-1)).toBe('late-lower');
	});

	test('an active overlay scope runs its own bindings and blocks every background lane', () => {
		const kb = createKeyboard({ getDocument: () => null });
		const scope = kb.createOverlayScope();
		const calls: string[] = [];
		cleanups.push(
			kb.register(
				{
					'⌘K': () => {
						calls.push('background');
					},
				},
				{ lane: 'transient' },
			),
		);
		cleanups.push(
			scope.register({
				'⌘K': () => {
					calls.push('owner');
				},
			}),
		);
		dispatch(kb, makeEvent({ key: 'k', metaKey: true }));
		const close = scope.activate();
		cleanups.push(close);
		dispatch(kb, makeEvent({ key: 'k', metaKey: true }));
		close();
		dispatch(kb, makeEvent({ key: 'k', metaKey: true }));
		expect(calls).toEqual(['background', 'owner', 'background']);
	});

	test('lane priority and latest registration apply within the active scope', () => {
		const kb = createKeyboard({ getDocument: () => null });
		const scope = kb.createOverlayScope();
		const calls: string[] = [];
		cleanups.push(
			scope.register(
				{
					e: () => {
						calls.push('transient');
						return false;
					},
				},
				{ lane: 'transient' },
			),
		);
		cleanups.push(
			scope.register({
				e: () => {
					calls.push('old-view');
				},
			}),
		);
		cleanups.push(
			scope.register(
				{
					e: () => {
						calls.push('screen');
					},
				},
				{ lane: 'screen' },
			),
		);
		cleanups.push(
			scope.register({
				e: () => {
					calls.push('new-view');
				},
			}),
		);
		cleanups.push(scope.activate());
		dispatch(kb, makeEvent({ key: 'e' }));
		expect(calls).toEqual(['transient', 'new-view']);
	});

	for (const lane of ['view', 'screen'] as const) {
		test(`an overlay's ${lane} Escape handler consumes Escape before native close, even while typing`, () => {
			const kb = createKeyboard({ getDocument: () => null });
			const scope = kb.createOverlayScope();
			const calls: string[] = [];
			const box = new FakeElement('textarea');
			cleanups.push(
				kb.register({
					Esc: () => {
						calls.push('background');
					},
				}),
			);
			cleanups.push(
				scope.register(
					{
						Esc: () => {
							calls.push('child');
						},
					},
					{ lane },
				),
			);
			cleanups.push(scope.activate());

			const event = dispatch(kb, makeEvent({ key: 'Escape', target: box }));
			expect(event.defaultPrevented).toBe(true);
			expect(box.blurred).toBe(false);
			expect(calls).toEqual(['child']);
		});
	}

	test('unhandled overlay Escape permits native close without blurring or reaching the screen', () => {
		const kb = createKeyboard({ getDocument: () => null });
		const scope = kb.createOverlayScope();
		const calls: string[] = [];
		const box = new FakeElement('textarea');
		cleanups.push(
			kb.register({
				Esc: () => {
					calls.push('background');
				},
			}),
		);
		cleanups.push(
			scope.register({
				Esc: () => {
					calls.push('declined');
					return false;
				},
			}),
		);
		cleanups.push(scope.activate());

		const event = dispatch(kb, makeEvent({ key: 'Escape', target: box }));
		expect(event.defaultPrevented).toBe(false);
		expect(box.blurred).toBe(false);
		expect(calls).toEqual(['declined']);
	});

	test('closing a scoped overlay during propagation cannot expose the lower overlay', () => {
		const kb = createKeyboard({ getDocument: () => null });
		const lower = kb.createOverlayScope();
		const upper = kb.createOverlayScope();
		let calls = 0;
		cleanups.push(
			lower.register({
				Esc: () => {
					calls++;
				},
			}),
		);
		cleanups.push(lower.activate());
		const closeUpper = upper.activate();
		cleanups.push(closeUpper);
		const event = dispatch(kb, makeEvent({ key: 'Escape' }), closeUpper);
		expect(event.defaultPrevented).toBe(false);
		expect(calls).toBe(0);
		dispatch(kb, makeEvent({ key: 'Escape' }));
		expect(calls).toBe(1);
	});

	test('a background chord clears without consuming the first Escape after an overlay opens', () => {
		const kb = createKeyboard({ getDocument: () => null });
		const scope = kb.createOverlayScope();
		cleanups.push(kb.register({ 'g n': () => {} }));
		dispatch(kb, makeEvent({ key: 'g' }));
		expect(kb.pendingChord()).toBe('g');
		cleanups.push(scope.activate());
		const escapeEvent = dispatch(kb, makeEvent({ key: 'Escape' }));
		expect(kb.pendingChord()).toBeNull();
		expect(escapeEvent.defaultPrevented).toBe(false);
	});

	test('a chord owned by the active overlay still resolves and consumes Escape to cancel', () => {
		const kb = createKeyboard({ getDocument: () => null });
		const scope = kb.createOverlayScope();
		let calls = 0;
		cleanups.push(
			scope.register({
				'g n': () => {
					calls++;
				},
			}),
		);
		cleanups.push(scope.activate());
		dispatch(kb, makeEvent({ key: 'g' }));
		expect(dispatch(kb, makeEvent({ key: 'Escape' })).defaultPrevented).toBe(
			true,
		);
		dispatch(kb, makeEvent({ key: 'g' }));
		dispatch(kb, makeEvent({ key: 'n' }));
		expect(calls).toBe(1);
	});

	test('a lower overlay chord cannot consume Escape in a newer overlay', () => {
		const kb = createKeyboard({ getDocument: () => null });
		const lower = kb.createOverlayScope();
		cleanups.push(lower.register({ 'g n': () => {} }));
		cleanups.push(lower.activate());
		dispatch(kb, makeEvent({ key: 'g' }));
		cleanups.push(kb.createOverlayScope().activate());
		expect(dispatch(kb, makeEvent({ key: 'Escape' })).defaultPrevented).toBe(
			false,
		);
		expect(kb.pendingChord()).toBeNull();
	});

	test('overlay closing between capture and bubble still blocks Escape from leaking behind it', () => {
		const kb = createKeyboard({ getDocument: () => null });
		const scope = kb.createOverlayScope();
		const calls: string[] = [];

		cleanups.push(
			kb.register(
				{
					Esc: () => {
						calls.push('leave-screen');
					},
				},
				{ lane: 'view' },
			),
		);
		const close = scope.activate();
		cleanups.push(close);

		// Popover closes itself during target phase on Escape.
		dispatch(kb, makeEvent({ key: 'Escape' }), () => {
			close();
		});
		expect(calls).toEqual([]);

		// Second Escape now reaches the view layer.
		dispatch(kb, makeEvent({ key: 'Escape' }));
		expect(calls).toEqual(['leave-screen']);
	});

	test('Escape ladder: chord -> transient -> blur text box -> view -> screen', () => {
		const kb = createKeyboard({ getDocument: () => null });
		let recording = true;
		const calls: string[] = [];

		cleanups.push(
			kb.register(
				{
					'g n': () => {
						calls.push('new');
					},
					Esc: () => {
						calls.push('screen-esc');
					},
				},
				{ lane: 'screen' },
			),
		);
		cleanups.push(
			kb.register(
				{
					Esc: () => {
						calls.push('view-esc');
					},
				},
				{ lane: 'view' },
			),
		);
		cleanups.push(
			kb.register(
				{
					Esc: () => {
						recording = false;
						calls.push('discard-rec');
					},
				},
				{ lane: 'transient', opaque: true, when: () => recording },
			),
		);

		// 1. Transient recording first.
		dispatch(kb, makeEvent({ key: 'Escape' }));
		expect(calls).toEqual(['discard-rec']);

		// 2. Blur text box second.
		const box = new FakeElement('textarea');
		dispatch(kb, makeEvent({ key: 'Escape', target: box }));
		expect(box.blurred).toBe(true);
		expect(calls).toEqual(['discard-rec']);

		// 3. Cancel pending chord third.
		dispatch(kb, makeEvent({ key: 'g' }));
		expect(kb.pendingChord()).toBe('g');
		dispatch(kb, makeEvent({ key: 'Escape' }));
		expect(kb.pendingChord()).toBeNull();
		expect(calls).toEqual(['discard-rec']);

		// 4. View layer fourth (does not fall through to screen).
		dispatch(kb, makeEvent({ key: 'Escape' }));
		expect(calls).toEqual(['discard-rec', 'view-esc']);
	});

	test('a pending prefix cannot cross a dialog close or a screen replacement', () => {
		const kb = createKeyboard({ getDocument: () => null });
		const calls: string[] = [];
		const press = (key: string) => dispatch(kb, makeEvent({ key }));
		const bindings = {
			'g i': () => calls.push('inbox'),
			i: () => calls.push('reply'),
		};
		const leave = kb.register(bindings);
		const dialog = kb.createOverlayScope();
		cleanups.push(dialog.register({ 'g i': () => calls.push('dialog') }));
		const close = dialog.activate();
		press('g');
		close();
		press('i');
		press('g');
		leave();
		cleanups.push(kb.register(bindings));
		press('i');
		expect(calls).toEqual(['reply', 'reply']);
	});

	test('new owners and replacement commands cannot inherit a sequence', () => {
		const kb = createKeyboard({ getDocument: () => null });
		const calls: string[] = [];
		let id = 'first';
		const press = (key: string) => dispatch(kb, makeEvent({ key }));
		cleanups.push(
			kb.register(() =>
				commandBindings(
					[{ id, label: id, shortcut: 'r i', run: () => calls.push(id) }],
					() => {},
				),
			),
		);
		press('r');
		const leave = kb.register({ 'r i': () => calls.push('new') });
		press('i');
		leave();
		press('r');
		id = 'second';
		press('i');
		expect(calls).toEqual(['first']);
		press('r');
		press('i');
		expect(calls).toEqual(['first', 'second']);
	});

	test('Tab cancels a prefix and still moves focus', () => {
		const kb = createKeyboard({ getDocument: () => null });
		cleanups.push(kb.register({ 'g i': () => {} }));
		dispatch(kb, makeEvent({ key: 'g' }));
		expect(dispatch(kb, makeEvent({ key: 'Tab' })).defaultPrevented).toBe(
			false,
		);
		expect(kb.pendingChord()).toBeNull();
	});

	test('a screen action wins over the collection fallback and pending hints follow cancellation', () => {
		const kb = createKeyboard({ getDocument: () => null });
		const calls: string[] = [];
		const prefixes: (string | null)[] = [];
		cleanups.push(
			kb.subscribeChord((key) => prefixes.push(key)),
			kb.register(
				{ j: () => calls.push('screen'), 'g i': () => calls.push('inbox') },
				{ lane: 'screen' },
			),
			kb.register({ j: () => calls.push('list') }, { lane: 'collection' }),
		);
		dispatch(kb, makeEvent({ key: 'j' }));
		dispatch(kb, makeEvent({ key: 'g' }));
		kb.cancelChord();
		dispatch(kb, makeEvent({ key: 'i' }));
		expect(calls).toEqual(['screen']);
		expect(prefixes).toEqual([null, 'g', null]);
	});

	test('chords resolve cleanly and unmatched second key cancels without firing bare actions', () => {
		const kb = createKeyboard({ getDocument: () => null });
		const calls: string[] = [];
		cleanups.push(
			kb.register(
				{
					e: () => {
						calls.push('archive');
					},
					'g i': () => {
						calls.push('inbox');
					},
					...digitBindings('g ', (i) => {
						calls.push(`chat-${i + 1}`);
					}),
				},
				{ lane: 'screen' },
			),
		);

		// g -> 1 works in capture phase.
		dispatch(kb, makeEvent({ key: 'g' }));
		dispatch(kb, makeEvent({ key: '1' }));
		expect(calls).toEqual(['chat-1']);

		// Typing "ge" cancels g chord without firing archive!
		dispatch(kb, makeEvent({ key: 'g' }));
		dispatch(kb, makeEvent({ key: 'e' }));
		expect(calls).toEqual(['chat-1']);
		expect(kb.pendingChord()).toBeNull();

		// g -> i works.
		dispatch(kb, makeEvent({ key: 'g' }));
		dispatch(kb, makeEvent({ key: 'i' }));
		expect(calls).toEqual(['chat-1', 'inbox']);
	});

	test('mod+ combos punch through typing targets while bare keys stand down', () => {
		const kb = createKeyboard({ getDocument: () => null });
		const calls: string[] = [];
		cleanups.push(
			kb.register(
				{
					e: () => {
						calls.push('archive');
					},
					'⌘Enter': () => {
						calls.push('send');
					},
					...digitBindings('mod+', (i) => {
						calls.push(`mod-${i + 1}`);
					}),
				},
				{ lane: 'screen' },
			),
		);

		const box = new FakeElement('textarea');
		dispatch(kb, makeEvent({ key: 'e', target: box }));
		dispatch(kb, makeEvent({ key: 'Enter', metaKey: true, target: box }));
		dispatch(
			kb,
			makeEvent({ key: '!', code: 'Digit2', ctrlKey: true, target: box }),
		);
		expect(calls).toEqual(['send', 'mod-2']);
	});

	test('Vim scrolling (d, u, g g, Shift+G) picks largest primary container, skips nav, and ignores unscrollable pages', () => {
		const makeScrollable = (
			tag: string,
			opts: {
				width: number;
				height: number;
				scrollHeight: number;
				attrs?: Record<string, string>;
				inNav?: boolean;
				inClosedDialog?: boolean;
			},
		) => {
			const log: string[] = [];
			const el = Object.assign(new FakeElement(tag, opts.attrs), {
				clientWidth: opts.width,
				clientHeight: opts.height,
				scrollHeight: opts.scrollHeight,
				parentElement: null as FakeElement | null,
				closest(selector: string) {
					if (opts.inClosedDialog && selector.includes('dialog:not([open])'))
						return el;
					if (opts.inNav && selector.includes('nav')) return el;
					return null;
				},
				scrollBy(s: ScrollToOptions) {
					log.push(`by:${s.top}:${s.behavior}`);
				},
				scrollTo(s: ScrollToOptions) {
					log.push(`to:${s.top}:${s.behavior}`);
				},
			});
			return { el, log };
		};

		// Desktop Mail shape: overflowing sidebar nav appears BEFORE the open reader in DOM order,
		// and a hidden closed dialog is larger still. The visible main reader must win.
		const nav = makeScrollable('div', {
			width: 240,
			height: 800,
			scrollHeight: 2000,
			inNav: true,
		});
		const closedDialog = makeScrollable('div', {
			width: 1200,
			height: 900,
			scrollHeight: 3000,
			inClosedDialog: true,
		});
		const sideList = makeScrollable('div', {
			width: 320,
			height: 800,
			scrollHeight: 2400,
		});
		const reader = makeScrollable('article', {
			width: 800,
			height: 600,
			scrollHeight: 2400,
		});
		const doc = {
			body: Object.assign(new FakeElement('body'), {
				querySelectorAll: () => [
					nav.el,
					closedDialog.el,
					sideList.el,
					reader.el,
				],
			}),
			documentElement: new FakeElement('html'),
			scrollingElement: null,
		} as unknown as Document;

		const kb = createKeyboard({ getDocument: () => doc });
		// A scrollable layout alone doesn't make the Vim keys available.
		expect(kb.shortcuts()).toEqual([]);
		const stop = kb.listen();
		expect(kb.shortcuts().map(({ keys }) => keys)).toEqual([
			'd',
			'u',
			'g g',
			'Shift+G',
		]);
		dispatch(kb, makeEvent({ key: 'd' }));
		dispatch(kb, makeEvent({ key: 'u', repeat: true }));
		dispatch(kb, makeEvent({ key: 'g' }));
		dispatch(kb, makeEvent({ key: 'g' }));
		dispatch(kb, makeEvent({ key: 'G', shiftKey: true }));
		expect(reader.log).toEqual([
			'by:300:smooth',
			'by:-300:instant',
			'to:0:smooth',
			'to:2400:smooth',
		]);
		expect(nav.log).toEqual([]);
		expect(closedDialog.log).toEqual([]);
		expect(sideList.log).toEqual([]);

		// Focused target inside the narrower side list scrolls the side list instead.
		const listChild = Object.assign(new FakeElement('div'), {
			parentElement: sideList.el,
		});
		dispatch(kb, makeEvent({ key: 'd', target: listChild }));
		expect(sideList.log).toEqual(['by:400:smooth']);

		// An active overlay blocks page scrolling behind it.
		const scope = kb.createOverlayScope();
		const close = scope.activate();
		cleanups.push(close);
		dispatch(kb, makeEvent({ key: 'd' }));
		expect(reader.log.length).toBe(4);
		close();
		stop();
		expect(kb.shortcuts()).toEqual([]);

		// A screen binding overrides built-in `d`.
		let customD = 0;
		cleanups.push(
			kb.register(
				{
					d: () => {
						customD++;
					},
				},
				{ lane: 'screen' },
			),
		);
		dispatch(kb, makeEvent({ key: 'd' }));
		expect(customD).toBe(1);
		expect(reader.log.length).toBe(4);

		// On an unscrollable page with no `g` bindings, pressing `g` does NOT arm a chord.
		const emptyDoc = {
			body: Object.assign(new FakeElement('body'), {
				querySelectorAll: () => [],
			}),
			documentElement: new FakeElement('html'),
			scrollingElement: null,
		} as unknown as Document;
		const emptyKb = createKeyboard({ getDocument: () => emptyDoc });
		const gEvent = dispatch(emptyKb, makeEvent({ key: 'g' }));
		expect(gEvent.defaultPrevented).toBe(false);
		expect(emptyKb.pendingChord()).toBeNull();
	});

	test('overlay scope isTop() reflects the topmost active overlay', () => {
		const kb = createKeyboard({ getDocument: () => null });
		const outer = kb.createOverlayScope();
		const inner = kb.createOverlayScope();
		expect(outer.isTop()).toBe(false);
		const closeOuter = outer.activate();
		cleanups.push(closeOuter);
		expect(outer.isTop()).toBe(true);
		expect(inner.isTop()).toBe(false);
		const closeInner = inner.activate();
		cleanups.push(closeInner);
		expect(outer.isTop()).toBe(false);
		expect(inner.isTop()).toBe(true);
		closeInner();
		expect(outer.isTop()).toBe(true);
		closeOuter();
		expect(outer.isTop()).toBe(false);
	});

	test('isVisibleControl skips null, display:none, and visibility:hidden controls', () => {
		expect(isVisibleControl(null)).toBe(false);
		expect(isVisibleControl(undefined)).toBe(false);
		expect(
			isVisibleControl({
				getClientRects: () => [],
			} as unknown as HTMLElement),
		).toBe(false);
		expect(
			isVisibleControl({
				getClientRects: () => [{ width: 40, height: 40 }],
				checkVisibility: () => false,
			} as unknown as HTMLElement),
		).toBe(false);
		expect(
			isVisibleControl({
				getClientRects: () => [{ width: 40, height: 40 }],
				checkVisibility: () => true,
			} as unknown as HTMLElement),
		).toBe(true);
	});

	test('a disabled link reserves its key, then follows the current address once', () => {
		const kb = createKeyboard({ getDocument: () => null });
		const calls: string[] = [];
		const link: IdentifiedCommand = {
			id: 'note',
			label: 'Open note',
			shortcut: 'n',
			href: '#/new',
			disabled: true,
		};
		const behind = kb.register(
			{ n: () => calls.push('behind') },
			{ lane: 'screen' },
		);
		const remove = kb.register(
			commandBindings([link], (href) => calls.push(href)),
		);
		const press = () => dispatch(kb, makeEvent({ key: 'n' }));
		try {
			press();
			link.disabled = false;
			press();
			link.href = '/apps/notes/#/n/one';
			press();
			link.href = '/apps/../#/outside';
			press();
			expect(calls).toEqual(['#/new', '/apps/notes/#/n/one']);
		} finally {
			remove();
			behind();
		}
	});

	test('imperative commands hand the original URL to the app only when available', () => {
		const opened: string[] = [];
		const follow = (href: string) => {
			opened.push(href);
		};
		const note = { label: 'Read', href: '#/n/a%2Fb?view=reader' } as const;
		runCommand({ ...note, pending: true }, follow);
		runCommand({ ...note, disabled: true }, follow);
		runCommand(note, follow);
		runCommand({ ...note, href: '/notes/#/new' }, follow);
		expect(opened).toEqual([note.href, '/notes/#/new']);
	});

	test('a command has exactly one target, and links cannot own work', () => {
		const label = { id: 'note', label: 'Open note' };
		const link = { ...label, href: '#/new' } satisfies Command;
		const mixed = { ...link, run() {} };
		// @ts-expect-error Even spreading two targets is invalid.
		mixed satisfies Command;
		// @ts-expect-error A label alone cannot be activated.
		label satisfies Command;
		({ ...link, pending: true }) satisfies Command;
		// @ts-expect-error Selection policy is not command data.
		({ ...link, preselect: true }) satisfies Command;
	});
});

test('shortcut help follows priority, availability, opaque layers and overlay lifetime', () => {
	const keyboard = createKeyboard({ getDocument: () => null });
	const run = () => {};
	keyboard.register(
		{ e: run, j: run },
		{ lane: 'collection', describe: () => 'List' },
	);
	const remove = keyboard.register(
		{ e: run, k: run },
		{ describe: (key) => (key === 'e' ? false : 'Previous') },
	);
	expect(keyboard.shortcuts()).toEqual([
		{ keys: 'k', label: 'Previous' },
		{ keys: 'j', label: 'List' },
	]);
	const dialog = keyboard.createOverlayScope();
	dialog.register({ i: run }, { describe: () => 'Edit' });
	const close = dialog.activate();
	expect(keyboard.shortcuts()).toEqual([{ keys: 'i', label: 'Edit' }]);
	close();
	remove();
	expect(keyboard.shortcuts()).toHaveLength(2);
	keyboard.register({}, { opaque: true, lane: 'transient' });
	expect(keyboard.shortcuts()).toEqual([]);
});
