// Build the same wire request for a fixed endpoint and a named Cloud document.
export function exchangeRequest({
	stateVector,
	update,
	generation,
	format,
}: Record<string, unknown>): RequestInit {
	return {
		method: 'POST',
		redirect: 'error',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({
			stateVector,
			update,
			generation: generation ?? 1,
			...(format === 'yjs' && { format: 'yjs' }),
		}),
	};
}
