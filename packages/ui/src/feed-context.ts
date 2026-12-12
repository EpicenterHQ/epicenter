export const feedContextKey = Symbol('feed');

/** What a `Post` reads from its `Feed`. */
export type FeedContext = {
	/** The `value` of the post the keyboard is on. */
	cursor: string | undefined;
	/** A mounted post carries the cursor's value. Without one, every post that opens is a Tab stop. */
	readonly cursorShown: boolean;
	/** A post carrying the cursor's value counts itself while it does; the returned function uncounts it. */
	claim(): () => void;
};
