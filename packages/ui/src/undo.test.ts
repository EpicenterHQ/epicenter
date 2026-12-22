import {
	afterEach,
	beforeEach,
	describe,
	expect,
	mock,
	spyOn,
	test,
} from 'bun:test';

import type { ExternalToast, ToastT } from 'svelte-sonner';

import { defaultKeyboard } from './keyboard.js';

const toasts = new Map<
	number,
	{ kind: 'default' | 'error'; options: ExternalToast }
>();
let nextId = 1;
const dismiss = mock((_id: string | number | undefined) => {});
const toast = Object.assign(
	mock((_message: string, options: ExternalToast) => {
		const id = nextId++;
		toasts.set(id, { kind: 'default', options });
		return id;
	}),
	{
		dismiss,
		error: mock((_message: string, options: ExternalToast) => {
			const id = nextId++;
			toasts.set(id, { kind: 'error', options });
			return id;
		}),
	},
);
await mock.module('svelte-sonner', () => ({ toast }));
const { offerUndo, UNDO_MS } = await import('./undo.js');

const previousElement = globalThis.Element;
const previousHtmlElement = globalThis.HTMLElement;

function z() {
	const value = {
		key: 'z',
		target: null,
		metaKey: false,
		ctrlKey: false,
		altKey: false,
		shiftKey: false,
		repeat: false,
		isComposing: false,
		keyCode: 0,
		defaultPrevented: false,
		preventDefault() {
			value.defaultPrevented = true;
		},
	};
	const event = value as unknown as KeyboardEvent;
	defaultKeyboard.handleCapture(event);
	defaultKeyboard.handleBubble(event);
	return event.defaultPrevented;
}
function record(id: string | number) {
	const found = toasts.get(Number(id));
	if (!found) throw new Error(`Missing toast ${id}`);
	return found;
}
function dismissToast(id: string | number, kind: 'onDismiss' | 'onAutoClose') {
	record(id).options[kind]?.({ id } as ToastT);
}
function clickUndo(id: string | number) {
	const action = record(id).options.action;
	if (!action || !('onClick' in action)) throw new Error('Missing Undo action');
	action.onClick(
		new Event('click') as unknown as MouseEvent & {
			currentTarget: HTMLButtonElement;
		},
	);
}

beforeEach(() => {
	Object.assign(globalThis, { Element: class {}, HTMLElement: class {} });
	toasts.clear();
	dismiss.mockClear();
});
afterEach(() => {
	for (const id of toasts.keys()) dismissToast(id, 'onDismiss');
	Object.assign(globalThis, {
		Element: previousElement,
		HTMLElement: previousHtmlElement,
	});
});

describe('offerUndo', () => {
	test('a refreshed screen cannot steal Z from the visible Undo', () => {
		const calls: string[] = [];
		offerUndo('Removed view', () => calls.push('view'));
		const release = defaultKeyboard.register(
			{
				z: () => {
					calls.push('mail');
				},
			},
			{ lane: 'screen' },
		);
		try {
			z();
			z();
			expect(calls).toEqual(['view', 'mail']);
		} finally {
			release();
		}
	});

	for (const callback of ['onAutoClose', 'onDismiss'] as const) {
		test(`${callback} removes the entry and unregisters Z`, () => {
			const undo = mock(() => {});
			const originalRegister = defaultKeyboard.register;
			const disposers: ReturnType<typeof mock<() => void>>[] = [];
			const register = spyOn(defaultKeyboard, 'register').mockImplementation(
				(...args) => {
					const dispose = mock(originalRegister(...args));
					disposers.push(dispose);
					return dispose;
				},
			);
			const id = offerUndo('Deleted', undo);
			expect(register).toHaveBeenCalledTimes(1);
			expect(record(id).options.duration).toBe(UNDO_MS);
			dismissToast(id, callback);
			expect(disposers[0]).toHaveBeenCalledTimes(1);
			expect(z()).toBe(false);
			expect(undo).not.toHaveBeenCalled();
			const next = offerUndo('Another deletion', undo);
			expect(register).toHaveBeenCalledTimes(2);
			dismissToast(next, callback);
			register.mockRestore();
		});
	}

	test('Z dismisses its toast and only undoes the newest remaining entry once', () => {
		const calls: string[] = [];
		const first = offerUndo('First', () => {
			calls.push('first');
		});
		const second = offerUndo('Second', () => {
			calls.push('second');
		});
		expect(z()).toBe(true);
		expect(dismiss).toHaveBeenCalledWith(second);
		expect(calls).toEqual(['second']);
		// Stale click on already-used toast does nothing.
		clickUndo(second);
		expect(calls).toEqual(['second']);
		expect(z()).toBe(true);
		expect(dismiss).toHaveBeenCalledWith(first);
		expect(calls).toEqual(['second', 'first']);
		expect(z()).toBe(false);
	});

	test('removing an older toast leaves the newest Undo reachable', () => {
		const oldUndo = mock(() => {});
		const newUndo = mock(() => {});
		const old = offerUndo('Old', oldUndo);
		offerUndo('New', newUndo);
		dismissToast(old, 'onAutoClose');
		expect(z()).toBe(true);
		expect(oldUndo).not.toHaveBeenCalled();
		expect(newUndo).toHaveBeenCalledTimes(1);
		expect(z()).toBe(false);
	});

	test('error retry toast uses toast.error with custom label and stays 1:1 with Z', () => {
		const retry = mock(() => {});
		const id = offerUndo('Could not restore', retry, 'Network down', {
			error: true,
			label: 'Try again',
		});
		const rec = record(id);
		expect(rec.kind).toBe('error');
		expect(rec.options.description).toBe('Network down');
		const action = rec.options.action;
		expect(action && 'label' in action ? action.label : undefined).toBe(
			'Try again',
		);
		expect(z()).toBe(true);
		expect(retry).toHaveBeenCalledTimes(1);
		expect(dismiss).toHaveBeenCalledWith(id);
		expect(z()).toBe(false);
	});

	test('stale toast actions cannot execute an expired Undo', () => {
		const undo = mock(() => {});
		const id = offerUndo('Deleted', undo);
		dismissToast(id, 'onAutoClose');
		clickUndo(id);
		expect(undo).not.toHaveBeenCalled();
		expect(z()).toBe(false);
	});
});
