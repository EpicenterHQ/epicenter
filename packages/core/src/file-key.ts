// A decoded key, not a URL. Never treat a user-supplied key as a base URL.
export function validFileKey(key: string) {
	return key
		.split('/')
		.every(
			(part) =>
				part.length > 0 &&
				!part.startsWith('.') &&
				part !== 'node_modules' &&
				!/[\\\p{Cc}\p{Cs}]/u.test(part),
		);
}
