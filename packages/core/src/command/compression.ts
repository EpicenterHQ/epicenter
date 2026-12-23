/**
 * HTTP revalidation (ETag / 304) and streaming gzip for eligible responses.
 * Each write is flushed (`Z_SYNC_FLUSH`), so an action's update reaches its
 * caller as it is sent rather than with the answer. Ranges always use the
 * original bytes untouched.
 */

import { pipeline, Readable } from 'node:stream';
import { createGzip, constants as zlib } from 'node:zlib';

const COMPRESSIBLE =
	/^(?:text\/|image\/svg|application\/(?:json|javascript|manifest\+json|x-ndjson))/;

/**
 * `response` revalidated and gzipped when the caller accepts it.
 */
export function gzipped(
	request: Request,
	{ pathname }: URL,
	response: Response,
) {
	const headersIn = response.headers;
	const tag = headersIn.get('etag');
	const compress =
		/^\/(?:actions|apps|files)\//.test(pathname) &&
		response.ok &&
		response.body !== null &&
		(tag === null || Number(headersIn.get('content-length')) >= 1024) &&
		COMPRESSIBLE.test(headersIn.get('content-type') ?? '');
	if (compress) headersIn.append('vary', 'accept-encoding');
	if (
		tag &&
		response.status === 200 &&
		(request.method === 'GET' || request.method === 'HEAD') &&
		request.headers
			.get('if-none-match')
			?.split(',')
			.some(
				(value) =>
					value.trim() === '*' ||
					value.trim().replace(/^W\//, '') === tag.slice(2),
			)
	) {
		const headers = new Headers(headersIn);
		headers.delete('content-length');
		return new Response(null, { status: 304, headers });
	}
	if (!compress || !response.body) return response;
	if (
		request.method === 'HEAD' ||
		request.headers.has('range') ||
		!/\bgzip\b(?!\s*;\s*q=0(?:\.0*)?\s*(?:,|$))/i.test(
			request.headers.get('accept-encoding') ?? '',
		)
	)
		return response;
	const compressor = createGzip({ flush: zlib.Z_SYNC_FLUSH });
	// Ending the pipe either way tells the action's stream its caller is gone.
	pipeline(Readable.fromWeb(response.body as never), compressor, () => {});
	const headers = new Headers(response.headers);
	headers.set('content-encoding', 'gzip');
	headers.delete('content-length');
	return new Response(Readable.toWeb(compressor) as ReadableStream, {
		status: response.status,
		headers,
	});
}
