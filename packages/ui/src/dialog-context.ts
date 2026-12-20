import { createContext } from 'svelte';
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
