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
const KEYBOARD_SCOPE_CONTEXT = Symbol('epicenter.keyboard.scope');

type KeyboardOverlay = {
	scope: ReturnType<Keyboard['createOverlayScope']>;
	isOpen: () => boolean;
};

/** Provide an isolated keyboard stack for tests or embedded previews. */
export function setKeyboard(keyboard: Keyboard): void {
	setContext(KEYBOARD_CONTEXT, keyboard);
	setContext(KEYBOARD_SCOPE_CONTEXT, undefined);
}

/** Read the active keyboard stack (Svelte context if provided, otherwise the window default). */
export function getKeyboard(): Keyboard {
	return hasContext(KEYBOARD_CONTEXT)
		? getContext<Keyboard>(KEYBOARD_CONTEXT)
		: defaultKeyboard;
}

/** Set the default priority lane for descendant components; overlay ownership is inherited separately. */
export function setKeyboardLane(lane: KeyboardLane): void {
	setContext(KEYBOARD_LANE_CONTEXT, lane);
}

function getDefaultLane(): KeyboardLane {
	return hasContext(KEYBOARD_LANE_CONTEXT)
		? getContext<KeyboardLane>(KEYBOARD_LANE_CONTEXT)
		: 'view';
}

/** Provide stable ownership to descendants; only opening the overlay activates its barrier. */
export function createKeyboardOverlay(when: () => boolean): void {
	const parent = getContext<KeyboardOverlay | undefined>(
		KEYBOARD_SCOPE_CONTEXT,
	);
	const scope = getKeyboard().createOverlayScope();
	const isOpen = () => when() && (!parent || parent.isOpen());
	setContext<KeyboardOverlay>(KEYBOARD_SCOPE_CONTEXT, { scope, isOpen });
	// Activate the parent before newly rendered nested overlays activate themselves.
	$effect.pre(() => {
		if (isOpen()) return scope.activate();
	});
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
	const overlay = getContext<KeyboardOverlay | undefined>(
		KEYBOARD_SCOPE_CONTEXT,
	);
	const lane = options.lane ?? getDefaultLane();
	const owner = overlay?.scope ?? keyboard;
	const getBindings =
		typeof bindings === 'function' ? bindings : () => bindings;

	$effect(() => {
		if (options.when && !options.when()) return;
		const resolved = getBindings();
		const hasKeys = Boolean(resolved && Object.values(resolved).some(Boolean));
		if (!hasKeys && !options.opaque) return;
		return owner.register(() => getBindings(), { ...options, lane });
	});
}
