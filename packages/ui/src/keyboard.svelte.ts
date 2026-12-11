import { getContext, hasContext, setContext } from 'svelte';
import {
	defaultKeyboard,
	type KeyBindingsInput,
	type Keyboard,
	type KeyboardLane,
	type KeyboardOptions,
} from './keyboard.js';

const KEYBOARD_CONTEXT = Symbol('epicenter.keyboard');
const KEYBOARD_LANE_CONTEXT = Symbol('epicenter.keyboard.lane');

/** Provide an isolated keyboard stack for tests or embedded previews. */
export function setKeyboard(keyboard: Keyboard): void {
	setContext(KEYBOARD_CONTEXT, keyboard);
}

/** Read the active keyboard stack (Svelte context if provided, otherwise the window default). */
export function getKeyboard(): Keyboard {
	return hasContext(KEYBOARD_CONTEXT)
		? getContext<Keyboard>(KEYBOARD_CONTEXT)
		: defaultKeyboard;
}

/** Set the default lane for descendant components (e.g. `'overlay'` inside a `Dialog`). */
export function setKeyboardLane(lane: KeyboardLane): void {
	setContext(KEYBOARD_LANE_CONTEXT, lane);
}

function getDefaultLane(): KeyboardLane {
	return hasContext(KEYBOARD_LANE_CONTEXT)
		? getContext<KeyboardLane>(KEYBOARD_LANE_CONTEXT)
		: 'view';
}

/**
 * Register a flat map of keyboard shortcuts on the active layer stack for the
 * lifetime of the calling Svelte component.
 *
 * Skips registering when the binding map is falsy/empty and the layer is not
 * `opaque`, so plain buttons without a `shortcut` prop put zero entries on the stack.
 */
export function useKeyboard(
	bindings: KeyBindingsInput | (() => KeyBindingsInput),
	options: KeyboardOptions = {},
): void {
	const keyboard = getKeyboard();
	const lane = options.lane ?? getDefaultLane();
	const getBindings =
		typeof bindings === 'function' ? bindings : () => bindings;

	$effect(() => {
		if (options.when && !options.when()) return;
		const resolved = getBindings();
		const hasKeys = Boolean(resolved && Object.values(resolved).some(Boolean));
		if (!hasKeys && !options.opaque) return;
		return keyboard.register(() => getBindings(), { ...options, lane });
	});
}
