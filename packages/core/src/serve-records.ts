import { validRecordKey } from './cloud-http.js';
import type { MarkdownFolder } from './files-api.js';
import { readJson, tooLarge } from './read-json.js';
import { limit, validText } from './record-text.js';

type Row = { key: string; source: string };
// Existing storage services can page at the source and preserve quota errors.
type Records = {
	list(
		cursor?: string,
		limit?: number,
	): Promise<{ records: Row[]; nextCursor: string | null }>;
	get(key: string): Promise<Row | null>;
	write(
		key: string,
		base: string | null,
		next: string | null,
	): Promise<{ status: number; body: unknown }>;
};

function folder(sources: MarkdownFolder['sources']): Records {
	return {
		list: (cursor, limit) => sources.page(cursor, limit),
		async get(key) {
			const source = await sources.get(key);
			return source === null ? null : { key, source };
		},
		async write(key, base, next) {
			const result = await sources.apply(key, { base, next });
			if (!result.ok)
				return {
					status: 409,
					body: {
						error: {
							code: 'conflict',
							current: result.current,
							message: 'Read the latest version before saving.',
						},
					},
				};
			return {
				status: next === null ? 204 : result.created ? 201 : 200,
				body: { ok: true },
			};
		},
	};
}

/** Serve a single authorized collection. The host resolves the collection;
 * only a decoded record key (never a filesystem path) crosses this boundary. */
export async function serveRecords(
	request: Request,
	collection: Records | Pick<MarkdownFolder, 'sources'>,
	key?: string,
	{
		readOnly = false,
		signal: lifetime,
		maxBodyBytes = 12 * limit + 1024,
	}: { readOnly?: boolean; signal?: AbortSignal; maxBodyBytes?: number } = {},
): Promise<Response> {
	const signal = lifetime
		? AbortSignal.any([request.signal, lifetime])
		: request.signal;
	const denied = () => new Response(null, { status: 403 });
	if (signal.aborted) return denied();
	const store =
		'sources' in collection ? folder(collection.sources) : collection;
	if (typeof store.list !== 'function')
		throw Error('Expected a record endpoint or a schema-free Markdown folder');
	const invalid = () => new Response(null, { status: 400 });
	const method = request.method;
	if (key === undefined) {
		if (method !== 'GET')
			return new Response(null, { status: 405, headers: { allow: 'GET' } });
		const query = new URL(request.url).searchParams;
		const cursor = query.get('cursor') ?? undefined;
		const requested = query.has('limit')
			? Number(query.get('limit'))
			: undefined;
		if (
			requested !== undefined &&
			(!Number.isSafeInteger(requested) || requested < 1)
		)
			return invalid();
		if (cursor !== undefined && !validRecordKey(cursor)) return invalid();
		const page = await store.list(cursor, requested);
		return signal.aborted ? denied() : Response.json(page);
	}
	if (
		!validRecordKey(key) ||
		('sources' in collection && !collection.sources.accepts(key))
	)
		return invalid();
	if (method === 'GET') {
		const row = await store.get(key);
		if (signal.aborted) return denied();
		return row === null
			? Response.json(
					{ error: { code: 'NotFound', message: 'Record not found.' } },
					{ status: 404 },
				)
			: Response.json(row);
	}
	const remove = method === 'DELETE';
	if (!remove && method !== 'PUT')
		return new Response(null, {
			status: 405,
			headers: { allow: 'GET, PUT, DELETE' },
		});
	if (readOnly) return denied();
	if (
		request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !==
		'application/json'
	)
		return new Response(null, { status: 415 });
	// Two sources, each byte potentially escaped as six JSON characters.
	if (!Number.isSafeInteger(maxBodyBytes) || maxBodyBytes < 1)
		throw Error('Invalid record body limit');
	const body = await readJson(
		request,
		signal,
		Math.min(maxBodyBytes, 12 * limit + 1024),
	);
	if (signal.aborted) return denied();
	if (body === tooLarge) return new Response(null, { status: 413 });
	if (
		!body ||
		typeof body !== 'object' ||
		!('base' in body) ||
		!(typeof body.base === 'string' || (!remove && body.base === null)) ||
		Object.keys(body).length !== (remove ? 1 : 2)
	)
		return invalid();
	const next = remove ? null : 'next' in body ? body.next : undefined;
	if (!remove && typeof next !== 'string') return invalid();
	for (const text of [body.base, next]) {
		if (
			typeof text === 'string' &&
			new TextEncoder().encode(text).length > limit
		)
			return new Response(null, { status: 413 });
	}
	if (
		(body.base !== null && !validText(body.base)) ||
		(next !== null && (typeof next !== 'string' || !validText(next)))
	)
		return new Response(null, { status: 422 });
	const { status, body: reply } = await store.write(key, body.base, next);
	if (signal.aborted) return denied();
	return status === 204
		? new Response(null, { status })
		: Response.json(reply, { status });
}
