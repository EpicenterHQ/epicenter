export const streamContextKey = Symbol('stream');

/** What an Entry reads from its Stream. */
export type StreamContext = {
	readonly look: 'bubbles' | 'posts';
	/** The `value` of the post the keyboard is on. */
	cursor: string | undefined;
	/** A mounted entry carries the cursor's value. Without one, every post that opens is a Tab stop. */
	readonly cursorShown: boolean;
	/** An entry carrying the cursor's value counts itself while it does; the returned function uncounts it. */
	claim(): () => void;
};
