export const listContextKey = Symbol('list');

export type ListVariant = 'default' | 'grouped' | 'nav' | 'table';

/** What a `Row` reads from its `List`. */
export type ListContext = {
	/** Row layout: stacked (`'default'`), sectioned (`'grouped'`), small-text navigation/menu (`'nav'`), or 1-line columnar (`'table'`). */
	readonly variant: ListVariant;
	/** The list ticks its rows: each row with a value draws a tick box in its start. */
	readonly ticking: boolean;
	isTicked(value: string): boolean;
	/** Tick or untick a row; with `shift`, every row from the last one ticked to it. */
	tick(value: string, shift: boolean): void;
	/** The `value` of the row the keyboard is on. */
	cursor: string | undefined;
	/** A mounted row carries the cursor's value. Without one, the current row is the Tab stop, or every row. */
	readonly cursorShown: boolean;
	/** A mounted row is marked `current`. */
	readonly currentShown: boolean;
	/** The current row counts itself while active; the returned function uncounts it. */
	claimCurrent(): () => void;
	/** A row carrying the cursor's value counts itself while it does; the returned function uncounts it. */
	claim(): () => void;
};
