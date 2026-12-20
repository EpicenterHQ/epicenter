import type { Cursor } from './cursor.svelte.js';

/** The title in a row and the tools above it occupy the same column. */
export const rowContent = 'min-w-0 flex-1 px-(--row-padding)';

export const listContextKey = Symbol('list');

export type ListVariant = 'default' | 'grouped' | 'menu' | 'table';

/** What a `Row` reads from its `List`. */
export type ListContext = {
	/** Row layout: stacked (`'default'`), sectioned (`'grouped'`), small-text navigation/menu (`'menu'`), or 1-line columnar (`'table'`). */
	readonly variant: ListVariant;
	/** The list ticks its rows: each row with a value draws a tick box in its start. */
	readonly ticking: boolean;
	isTicked(value: string): boolean;
	/** Tick or untick a row; with `shift`, every row from the last one ticked to it. */
	tick(value: string, shift: boolean): void;
	readonly roving: Cursor;
};
