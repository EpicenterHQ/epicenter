import { validFileKey } from './file-key.js';

/** The host authorizes the mount. Its reader decides what keys exist. */
export async function serveFile(
	request: Request,
	files: { get(key: string): Blob | undefined | Promise<Blob | undefined> },
	key: string,
) {
	if (request.method !== 'GET' && request.method !== 'HEAD')
		return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } });
	request.signal.throwIfAborted();
	if (!validFileKey(key)) return new Response(null, { status: 404 });
	const file = await files.get(key);
	request.signal.throwIfAborted();
	if (!file) return new Response(null, { status: 404 });
	return new Response(request.method === 'HEAD' ? null : file, {
		headers: {
			'content-type': file.type || 'application/octet-stream',
			'content-length': String(file.size),
			'content-disposition': 'attachment',
			'content-security-policy': 'sandbox',
			'x-content-type-options': 'nosniff',
			'cache-control': 'private, no-store',
		},
	});
}
