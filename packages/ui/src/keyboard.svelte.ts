import { getContext, setContext } from 'svelte';

import { getCommandLinkHandler } from './command-links.js';
import {
	type Command,
	commandBindings,
	isCommandAvailable,
} from './commands.js';
import {
	defaultKeyboard,
	isVisibleControl,
	type KeyBindingsInput,
	type Keyboard,
	type KeyboardOptions,
} from './keyboard.js';

const KEYBOARD_SCOPE_CONTEXT = Symbol('epicenter.keyboard.scope');

type KeyboardOverlay = {
	scope: ReturnType<Keyboard['createOverlayScope']> | undefined;
	isOpen: () => boolean;
};

/** Provide stable overlay ownership to descendants; opening activates its barrier. */
export function createKeyboardOverlay(
	when: () => boolean,
	{ inheritWhenInactive = false } = {},
): {
	isTop: () => boolean;
} {
	const parent = getContext<KeyboardOverlay | undefined>(
		KEYBOARD_SCOPE_CONTEXT,
	);
	const scope = defaultKeyboard.createOverlayScope();
	const isOpen = () => when() && (!parent || parent.isOpen());
	// An always-mounted composer can borrow its parent's scope between recordings.
	// A closed dialog, in contrast, must never lend its keys to the page.
	setContext<KeyboardOverlay>(KEYBOARD_SCOPE_CONTEXT, {
		get scope() {
			return inheritWhenInactive && !when() ? parent?.scope : scope;
		},
		isOpen: () =>
			(inheritWhenInactive || when()) && (!parent || parent.isOpen()),
	});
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
 * `opaque`. A shortcut hint alone does not register a binding.
 */
export function useKeyboard(
	bindings: KeyBindingsInput | (() => KeyBindingsInput),
	{
		control,
		...options
	}: KeyboardOptions & {
		control?: () => HTMLElement | null;
	} = {},
): void {
	const overlay = getContext<KeyboardOverlay | undefined>(
		KEYBOARD_SCOPE_CONTEXT,
	);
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
		const owner = overlay?.scope ?? defaultKeyboard;
		// Check layout at dispatch, not mount: CSS can reveal a control without a Svelte update.
		return owner.register(
			getBindings,
			control
				? {
						...options,
						when: () =>
							(options.when?.() ?? true) && isVisibleControl(control()),
					}
				: options,
		);
	});
}

/** Register commands in the current keyboard scope, optionally tied to a visible control. */
export function useCommands<T extends Command>(
	commands: () => readonly T[],
	options: KeyboardOptions & {
		control?: () => HTMLElement | null;
	} = {},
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
