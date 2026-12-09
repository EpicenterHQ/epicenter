/**
 * Ticking a list's rows for a bulk action. The List owns the box, x, shift-click and Escape; what a tick
 * means, and what is done with the ticked rows, is the app's. Kept apart from List.svelte so a test can run it.
 */
export type Ticks = {
	/** The values of the ticked rows. Replaced, never changed in place. */
	ticked: ReadonlySet<string>;
	/** The row last ticked or unticked by hand, which a shift-click reaches from. */
	anchor?: string;
};

/**
 * Tick or untick one row. With `shift`, every row from the anchor to this one, in the order they are
 * shown, takes the state this row turns to, as in a mail list.
 */
export function tick(
	{ ticked, anchor }: Ticks,
	value: string,
	order: readonly string[],
	shift = false,
): Ticks {
	const on = !ticked.has(value);
	const from = shift && anchor !== undefined ? order.indexOf(anchor) : -1;
	const to = order.indexOf(value);
	const reached =
		from < 0 || to < 0
			? [value]
			: order.slice(Math.min(from, to), Math.max(from, to) + 1);
	const next = new Set(ticked);
	for (const each of reached) {
		if (on) next.add(each);
		else next.delete(each);
	}
	return { ticked: next, anchor: value };
}

/**
 * What a key does to the ticks while focus is in the list: x ticks or unticks the row the keyboard is on,
 * and Escape unticks everything. Returns nothing when the key is not the list's, so the app still gets it:
 * an Escape with nothing ticked can close the pane.
 */
export function tickKey(
	ticks: Ticks,
	key: string,
	cursor: string | undefined,
	order: readonly string[],
): Ticks | undefined {
	if (key === 'Escape')
		return ticks.ticked.size ? { ticked: new Set() } : undefined;
	if (
		key.toLowerCase() === 'x' &&
		cursor !== undefined &&
		order.includes(cursor)
	)
		return tick(ticks, cursor, order);
	return undefined;
}
