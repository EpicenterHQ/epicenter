export function validRecordKey(key: unknown): key is string {
	return (
		typeof key === 'string' &&
		key.length > 0 &&
		key !== '.' &&
		key !== '..' &&
		!/[\\/\p{Cc}\p{Cs}]/u.test(key) &&
		new TextEncoder().encode(key).length <= 240
	);
}

// Shared by the browser, CLI and Bun. Return paths relative to /v1/.
export function cloudRequest(action: string, input: Record<string, unknown>) {
	const {
		collection,
		key,
		base,
		next,
		stateVector,
		update,
		generation,
		cursor,
	} = input;
	function request(path: string, method = 'GET', body?: object) {
		const init: RequestInit = { method, redirect: 'error' };
		if (body) {
			init.headers = { 'content-type': 'application/json' };
			init.body = JSON.stringify(body);
		}
		return { path, init };
	}
	if (action === 'collections') return request('collections');
	if (action === 'documents') {
		const params = new URLSearchParams();
		if (input.after !== undefined) params.set('after', String(input.after));
		if (input.limit !== undefined) params.set('limit', String(input.limit));
		return request('documents?' + params.toString());
	}
	if (
		typeof collection !== 'string' ||
		!/^[a-z][a-z0-9-]{0,62}$/.test(collection)
	)
		return;
	const doc = 'documents/' + collection;
	if (action === 'document') return request(doc);
	if (action === 'remove-document') return request(doc, 'DELETE');
	if (action === 'sync' || action === 'pull') {
		if (action === 'pull' && update !== undefined) return;
		// A reset must never silently reattach the previous offline replica.
		return request(doc + '/sync', 'POST', {
			stateVector,
			update,
			generation: generation ?? 1,
			...(input.format === 'yjs' && { format: 'yjs' }),
		});
	}
	const list = 'records/' + collection;
	if (action === 'list')
		return request(
			list +
				(typeof cursor === 'string'
					? '?cursor=' + encodeURIComponent(cursor)
					: ''),
		);
	if (!validRecordKey(key)) return;
	const item = list + '/' + encodeURIComponent(key);
	if (action === 'get') return request(item);
	if (action === 'write') {
		if (next === null && typeof base === 'string')
			return request(item, 'DELETE', { base });
		if (typeof next === 'string' && (base === null || typeof base === 'string'))
			return request(item, 'PUT', { base, next });
	}
}
