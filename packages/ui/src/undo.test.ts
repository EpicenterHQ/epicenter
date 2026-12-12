import {
	afterEach,
	beforeEach,
	describe,
	expect,
	jest,
	mock,
	spyOn,
	test,
} from 'bun:test';
import type { ExternalToast, ToastT } from 'svelte-sonner';
import { defaultKeyboard } from './keyboard.js';

const toasts = new Map<number, ExternalToast>();
let nextId = 1;
const dismiss = mock((_id: string | number | undefined) => {});
const toast = Object.assign(
	mock((_message: string, options: ExternalToast) => {
		const id = nextId++;
		toasts.set(id, options);
		return id;
	}),
	{ dismiss },
);
mock.module('svelte-sonner', () => ({ toast }));
const { offerUndo, UNDO_MS } = await import('./undo.js');

// The router only needs instanceof checks for a null event target in these tests.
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
function options(id: string | number) {
	const options = toasts.get(Number(id));
	if (!options) throw new Error(`Missing toast ${id}`);
	return options;
}
function dismissToast(id: string | number, kind: 'onDismiss' | 'onAutoClose') {
	options(id)[kind]?.({ id } as ToastT);
}
function clickUndo(id: string | number) {
	const action = options(id).action;
	if (!action || !('onClick' in action)) throw new Error('Missing Undo action');
	action.onClick(
		new Event('click') as unknown as MouseEvent & {
			currentTarget: HTMLButtonElement;
		},
	);
}
async function settle() {
	await Promise.resolve();
	await Promise.resolve();
}

beforeEach(() => {
	jest.useFakeTimers();
	Object.assign(globalThis, { Element: class {}, HTMLElement: class {} });
	toasts.clear();
	dismiss.mockClear();
});
afterEach(async () => {
	for (const id of toasts.keys()) dismissToast(id, 'onDismiss');
	await settle();
	jest.runAllTimers();
	jest.useRealTimers();
	Object.assign(globalThis, {
		Element: previousElement,
		HTMLElement: previousHtmlElement,
	});
});

describe('offerUndo', () => {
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
			expect(options(id).duration).toBe(UNDO_MS);
			dismissToast(id, callback);
			expect(disposers[0]).toHaveBeenCalledTimes(1);
			expect(z()).toBe(false);
			expect(undo).not.toHaveBeenCalled();
			// A new offer must install its own binding after the old one was removed.
			const next = offerUndo('Another deletion', undo);
			expect(register).toHaveBeenCalledTimes(2);
			dismissToast(next, callback);
			register.mockRestore();
		});
	}

	test('Z dismisses its toast and only undoes the newest remaining entry', async () => {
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
		await settle();
		clickUndo(second);
		expect(calls).toEqual(['second']);
		expect(z()).toBe(true);
		expect(dismiss).toHaveBeenCalledWith(first);
		await settle();
		expect(calls).toEqual(['second', 'first']);
		expect(z()).toBe(false);
	});

	test('removing an older toast leaves the newest Undo reachable', async () => {
		const oldUndo = mock(() => {});
		const newUndo = mock(() => {});
		const old = offerUndo('Old', oldUndo);
		offerUndo('New', newUndo);
		dismissToast(old, 'onAutoClose');
		expect(z()).toBe(true);
		await settle();
		expect(oldUndo).not.toHaveBeenCalled();
		expect(newUndo).toHaveBeenCalledTimes(1);
		expect(z()).toBe(false);
	});

	for (const failure of ['false', 'reject', 'throw'] as const) {
		test(`${failure} restores a retryable Undo and a successful retry removes it`, async () => {
			let attempts = 0;
			const id = offerUndo('Deleted', () => {
				attempts++;
				if (attempts > 1) return true;
				if (failure === 'throw') throw new Error('Temporary failure');
				return failure === 'false'
					? Promise.resolve(false)
					: Promise.reject(new Error('Temporary failure'));
			});
			expect(z()).toBe(true);
			await settle();
			// Sonner can deliver a dismissal after the callback has already failed.
			dismissToast(id, 'onDismiss');
			expect(z()).toBe(true);
			await settle();
			expect(attempts).toBe(2);
			expect(z()).toBe(false);
			jest.advanceTimersByTime(UNDO_MS);
			expect(z()).toBe(false);
		});

		test(`${failure} retry expires after a fresh UNDO_MS`, async () => {
			const undo = mock(() => {
				if (failure === 'throw') throw new Error('Temporary failure');
				return failure === 'false'
					? Promise.resolve(false)
					: Promise.reject(new Error('Temporary failure'));
			});
			offerUndo('Deleted', undo);
			jest.advanceTimersByTime(UNDO_MS - 1);
			expect(z()).toBe(true);
			await settle();
			jest.advanceTimersByTime(UNDO_MS - 1);
			// Not expired yet: this runs a retry and starts a fresh expiry window.
			expect(z()).toBe(true);
			await settle();
			jest.advanceTimersByTime(UNDO_MS);
			expect(z()).toBe(false);
			expect(undo).toHaveBeenCalledTimes(2);
		});
	}

	test('keyboard and toast cannot execute an in-flight async Undo twice', async () => {
		let resolve!: (value: boolean) => void;
		const undo = mock(
			() =>
				new Promise<boolean>((done) => {
					resolve = done;
				}),
		);
		const id = offerUndo('Deleted', undo);
		clickUndo(id);
		expect(z()).toBe(false);
		clickUndo(id);
		expect(undo).toHaveBeenCalledTimes(1);
		resolve(false);
		await settle();
		expect(z()).toBe(true);
		clickUndo(id);
		expect(undo).toHaveBeenCalledTimes(2);
		resolve(true);
		await settle();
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
