import { createContext, hasContext, setContext } from 'svelte';

import type { KeyBindingsInput } from './keyboard.js';

export const [getDialog, setDialog] = createContext<{
	isOpen(): boolean;
	close(): void;
	shortcuts(): KeyBindingsInput;
}>();

export const [getDialogLabels, setDialogLabels] = createContext<{
	title?: string;
	description?: string;
}>();

const nativeModal = Symbol('native-modal');

/** A body portal is inert outside a modal dialog. Mark only the content subtree. */
export function markNativeModal() {
	setContext(nativeModal, true);
}

export function insideNativeModal() {
	return hasContext(nativeModal);
}
