import { recordRequest } from './cloud-http.js';
import { recordCollection } from './document/cloud-client.js';
import { httpDocument as bind } from './document/http-document.js';
import { operations } from './document/transport.js';
import { validFileKey } from './file-key.js';

export { serveRecords } from './serve-records.js';
export { serveFile } from './serve-file.js';
export { serveDocument, type DocumentPort } from './document/serve-document.js';

type Transport = {
	signal: AbortSignal;
	send?: (url: string, init: RequestInit) => Promise<Response>;
};

function endpoint(value: string | URL) {
	const url = new URL(value);
	if (
		!['http:', 'https:'].includes(url.protocol) ||
		url.username ||
		url.password ||
		url.hash
	)
		throw Error('Expected an HTTP endpoint without credentials or fragment');
	return url;
}

// Never attach ambient credentials or follow a redirect to a new destination.
const direct = (url: string, init: RequestInit) =>
	fetch(url, { ...init, credentials: 'omit', redirect: 'error' });

/** For public documents the exact permanent URL is the identity. Never
 * reuse it for a different document. Private connections provide a verified
 * identity and lifetime instead, even when the URL stays the same. */
export function httpDocument(
	value: string | URL,
	access?: Transport & {
		documentId: string;
		generation: number;
		readOnly?: boolean;
	},
) {
	const url = endpoint(value);
	if (access === undefined) {
		if (url.href.includes('?') || url.href.includes('#'))
			throw Error(
				'A public document needs a permanent URL without query or fragment',
			);
		return bind((init) => direct(url.href, init), {
			signal: new AbortController().signal,
			generation: 1,
			destination: { server: url.href, id: 'public' },
		});
	}
	const { documentId, generation, signal, readOnly, send = direct } = access;
	return bind((init) => send(url.href, init), {
		signal,
		generation,
		readOnly,
		destination: { server: url.origin, id: documentId },
	});
}

/** Bind one Markdown collection, not a Cloud account or a /v1 prefix. */
export function httpRecords(
	value: string | URL,
	{
		signal = new AbortController().signal,
		send = direct,
	}: Partial<Transport> = {},
) {
	const url = endpoint(value);
	if (url.search) throw Error('Expected a collection URL without a query');
	const list = url.href.replace(/\/$/, '');
	const call = operations(async (operation, input, signal) => {
		const plan = recordRequest(list, operation, input);
		if (!plan) return new Response(null, { status: 400 });
		return send(plan.path, { ...plan.init, signal });
	});
	return recordCollection(call, signal);
}

/** A read-only file tree. Each key is relative to this mount, not a URL. */
export function httpFiles(
	value: string | URL,
	{ signal, send = direct }: Partial<Transport> = {},
) {
	const url = endpoint(value);
	if (url.href.includes('?') || url.href.includes('#'))
		throw Error('Expected a file mount without a query or fragment');
	const root = url.href.replace(/\/$/, '');
	return {
		async get(key: string) {
			if (!validFileKey(key)) throw Error('Expected a relative file key');
			signal?.throwIfAborted();
			const response = await send(
				root + '/' + key.split('/').map(encodeURIComponent).join('/'),
				{ method: 'GET', signal, redirect: 'error' },
			);
			if (response.status !== 200 || signal?.aborted) {
				void response.body?.cancel().catch(() => {});
				signal?.throwIfAborted();
				if (response.status === 404) return undefined;
				throw Error('File request failed: ' + response.status);
			}
			const blob = await response.blob();
			signal?.throwIfAborted();
			return blob;
		},
	};
}
