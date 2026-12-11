import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import {
	ariaKeyShortcut,
	createKeyboard,
	digitBindings,
	isControlTarget,
	isTypingTarget,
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

class FakeButton extends FakeElement {
	constructor(attrs: Record<string, string> = {}) {
		super('button', attrs);
	}
}

const prevGlobals = {
	Node: globalThis.Node,
	Element: globalThis.Element,
	HTMLElement: globalThis.HTMLElement,
	HTMLButtonElement: globalThis.HTMLButtonElement,
};

(globalThis as Record<string, unknown>).Node = FakeElement;
(globalThis as Record<string, unknown>).Element = FakeElement;
(globalThis as Record<string, unknown>).HTMLElement = FakeElement;
(globalThis as Record<string, unknown>).HTMLButtonElement = FakeButton;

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
		expect(isControlTarget(radio as unknown as EventTarget, ' ')).toBe(false);
	});

	test('overlay scope blocks behind the barrier while allowing shortcuts mounted inside it', () => {
		const kb = createKeyboard({ getDocument: () => null });
		let open = true;
		const calls: string[] = [];

		cleanups.push(
			kb.register(
				{
					e: () => {
						calls.push('archive-behind');
					},
					'⌘K': () => {
						calls.push('open-behind');
					},
				},
				{ lane: 'screen' },
			),
		);
		cleanups.push(
			kb.register({}, { lane: 'overlay', opaque: true, when: () => open }),
		);
		cleanups.push(
			kb.register(
				{
					'⌘K': () => {
						open = false;
						calls.push('close-inside');
					},
				},
				{ lane: 'overlay', when: () => open },
			),
		);

		// Behind-dialog bare key is blocked.
		dispatch(kb, makeEvent({ key: 'e' }));
		expect(calls).toEqual([]);

		// Inside-dialog ⌘K runs above the barrier!
		dispatch(kb, makeEvent({ key: 'k', metaKey: true }));
		expect(calls).toEqual(['close-inside']);
		expect(open).toBe(false);

		// Once closed, behind-dialog keys work again.
		dispatch(kb, makeEvent({ key: 'e' }));
		expect(calls).toEqual(['close-inside', 'archive-behind']);
	});

	test('overlay closing between capture and bubble still blocks Escape from leaking behind it', () => {
		const kb = createKeyboard({ getDocument: () => null });
		let open = true;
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
		cleanups.push(
			kb.register({}, { lane: 'overlay', opaque: true, when: () => open }),
		);

		// Popover closes itself during target phase on Escape.
		dispatch(kb, makeEvent({ key: 'Escape' }), () => {
			open = false;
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
});
