import { recordRequest } from './cloud-http.js';
import { recordCollection } from './document/cloud-client.js';
import { httpDocument as bind } from './document/http-document.js';
import { operations } from './document/transport.js';

export { serveRecords } from './serve-records.js';
export { serveDocument } from './document/serve-document.js';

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

/** One exchange URL. The connection must supply the verified owner-scoped
 * document identity and generation; a URL alone identifies neither. */
export function httpDocument(
	value: string | URL,
	{
		documentId,
		generation,
		signal,
		readOnly,
		send = direct,
	}: Transport & { documentId: string; generation: number; readOnly?: boolean },
) {
	const url = endpoint(value);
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
