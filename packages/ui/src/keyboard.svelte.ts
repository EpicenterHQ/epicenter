import { getContext, setContext } from 'svelte';

import {
	type Command,
	commandBindings,
	isCommandAvailable,
} from './commands.js';
import {
	defaultKeyboard,
	type KeyBindingsInput,
	type Keyboard,
	type KeyboardOptions,
} from './keyboard.js';
import { getCommandLinkHandler } from './command-links.js';

const KEYBOARD_SCOPE_CONTEXT = Symbol('epicenter.keyboard.scope');

type KeyboardOverlay = {
	scope: ReturnType<Keyboard['createOverlayScope']>;
	isOpen: () => boolean;
};

/** Provide stable overlay ownership to descendants; opening activates its barrier. */
export function createKeyboardOverlay(when: () => boolean): {
	isTop: () => boolean;
} {
	const parent = getContext<KeyboardOverlay | undefined>(
		KEYBOARD_SCOPE_CONTEXT,
	);
	const scope = defaultKeyboard.createOverlayScope();
	const isOpen = () => when() && (!parent || parent.isOpen());
	setContext<KeyboardOverlay>(KEYBOARD_SCOPE_CONTEXT, { scope, isOpen });
	// Activate the parent before newly rendered nested overlays activate themselves.
	$effect.pre(() => {
		if (isOpen()) return scope.activate();
	});
	return { isTop: scope.isTop };
}

/**
 * Register a flat map of keyboard shortcuts on the layer stack for the lifetime
 * of the calling Svelte component (automatically scoped to any enclosing overlay).
 *
 * Skips registering when the binding map is falsy/empty and the layer is not
 * `opaque`, so plain buttons without a `shortcut` prop put zero entries on the stack.
 */
export function useKeyboard(
	bindings: KeyBindingsInput | (() => KeyBindingsInput),
	options: KeyboardOptions = {},
): void {
	const overlay = getContext<KeyboardOverlay | undefined>(
		KEYBOARD_SCOPE_CONTEXT,
	);
	const owner = overlay?.scope ?? defaultKeyboard;
	const getBindings =
		typeof bindings === 'function' ? bindings : () => bindings;

	// Refresh live bindings without moving this owner or cancelling an armed prefix.
	const active = $derived.by(() => {
		if (options.when && !options.when()) return false;
		const resolved = getBindings();
		return Boolean(
			options.opaque || (resolved && Object.values(resolved).some(Boolean)),
		);
	});
	$effect(() => {
		if (!active) return;
		return owner.register(getBindings, options);
	});
}

/** Register a screen's current command set in its existing keyboard scope. */
export function useCommands<T extends Command>(
	commands: () => readonly T[],
	options: KeyboardOptions = {},
) {
	const follow = getCommandLinkHandler();
	const bindings = $derived(commandBindings(commands(), follow));
	useKeyboard(() => bindings, {
		describe(key) {
			const item = commands().find((command) => command.shortcut === key);
			return item && isCommandAvailable(item) ? item.label : false;
		},
		...options,
	});
}
