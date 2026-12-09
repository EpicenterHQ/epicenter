export const listContextKey = Symbol('list');

/** What a Row reads from its List. */
export type ListContext = {
	/** Rows 36 high in small text. */
	readonly compact: boolean;
	/** Where a row's detail sits, once the list names an arrangement: under its title, or beside it. */
	readonly detail: 'under' | 'beside' | undefined;
	/** The list ticks its rows: each row with a value draws a tick box in its start. */
	readonly ticking: boolean;
	isTicked(value: string): boolean;
	/** Tick or untick a row; with `shift`, every row from the last one ticked to it. */
	tick(value: string, shift: boolean): void;
	/** The `value` of the row the keyboard is on. */
	cursor: string | undefined;
	/** A mounted row carries the cursor's value. Without one, the open row is the Tab stop, or every row. */
	readonly cursorShown: boolean;
	/** A mounted row is the open one. */
	readonly openShown: boolean;
	/** The open row counts itself while it is open; the returned function uncounts it. */
	claimOpen(): () => void;
	/** A row carrying the cursor's value counts itself while it does; the returned function uncounts it. */
	claim(): () => void;
};
