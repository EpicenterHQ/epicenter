export const limit = 256 * 1024;
export function validText(source: string) {
	return (
		typeof source === 'string' &&
		!/[\0\p{Cs}]/u.test(source) &&
		new TextEncoder().encode(source).length <= limit
	);
}
export function check(source: string) {
	if (!validText(source))
		throw Error('Expected at most 256 KiB of UTF-8 text without NUL.');
}

export function validateProposal(base: unknown, next: unknown) {
	if (next === null && typeof base !== 'string')
		throw Error('Deletion requires the original text.');
	if (next !== null && typeof next !== 'string')
		throw Error('Invalid next value.');
	if (base !== null && typeof base !== 'string') throw Error('Invalid base.');
}
