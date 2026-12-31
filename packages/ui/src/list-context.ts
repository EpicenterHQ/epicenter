import type { RovingFocus } from './roving-focus.svelte.js';

export const rowContent = 'min-w-0 flex-1 px-(--row-padding)';
export const listContextKey = Symbol('list');
export type ListVariant = 'default' | 'grouped' | 'menu' | 'table';
export type ListContext = {
	readonly variant: ListVariant;
	readonly focus: RovingFocus;
};
