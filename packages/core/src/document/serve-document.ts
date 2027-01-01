import { type Static, Type as t } from 'typebox';
import { Check } from 'typebox/value';

import { encodedLimit } from './limits.js';

const input = t.Object(
	{
		format: t.Literal('yjs'),
		stateVector: t.String({ minLength: 1, maxLength: encodedLimit }),
		update: t.Optional(t.String({ minLength: 1, maxLength: encodedLimit })),
		generation: t.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
	},
	{ additionalProperties: false },
);

type DocumentPort = {
	/** Permit pulls and subscriptions, but never dispatch an upload. */
	readOnly?: boolean;
	/** Abort when the authorization expires or is revoked. */
	signal?: AbortSignal;
	exchange: (
		body: Static<typeof input>,
		signal: AbortSignal,
	) => Promise<Response>;
	watch?: {
		generation: number;
		listen: (
			vector: string,
			emit: (change: { update: string }) => void,
			signal: AbortSignal,
		) => Promise<unknown>;
	};
};

// Bound bytes actually read, including chunked bodies without Content-Length.
const limit = 2 * encodedLimit + 4096;
async function read(request: Request, signal: AbortSignal) {
	const reader = request.body?.getReader();
	if (!reader) return null;
	const cancel = () => {
		void reader.cancel().catch(() => {});
	};
	signal.addEventListener('abort', cancel, { once: true });
	let bytes = 0;
	let text = '';
	const decoder = new TextDecoder('utf-8', { fatal: true });
	try {
		while (true) {
			signal.throwIfAborted();
			const chunk = await reader.read();
			if (chunk.done) break;
			bytes += chunk.value.byteLength;
			if (bytes > limit) return tooLarge;
			text += decoder.decode(chunk.value, { stream: true });
		}
		return JSON.parse(text + decoder.decode()) as unknown;
	} catch {
		return null;
	} finally {
		signal.removeEventListener('abort', cancel);
		cancel();
	}
}
const tooLarge = Symbol('oversize');

/** Mount behind authorization for one document. The host owns the route,
 * storage and grant lifetime. A watch must end when the grant is withdrawn. */
export function serveDocument(port: DocumentPort) {
	return async (request: Request): Promise<Response> => {
		if (request.method !== 'POST')
			return new Response(null, { status: 405, headers: { allow: 'POST' } });
		const mediaType = request.headers
			.get('content-type')
			?.split(';')[0]
			?.trim()
			.toLowerCase();
		if (mediaType !== 'application/json')
			return new Response(null, { status: 415 });
		const signal = port.signal
			? AbortSignal.any([request.signal, port.signal])
			: request.signal;
		if (signal.aborted) return new Response(null, { status: 403 });
		const body = await read(request, signal);
		if (signal.aborted) return new Response(null, { status: 403 });
		if (body === tooLarge) return new Response(null, { status: 413 });
		if (!Check(input, body)) return new Response(null, { status: 400 });
		if (port.readOnly && body.update !== undefined)
			return new Response(null, { status: 403 });
		if (request.headers.get('accept') !== 'application/x-ndjson') {
			const reply = await port.exchange(body, signal);
			if (!signal.aborted) return reply;
			void reply.body?.cancel().catch(() => {});
			return new Response(null, { status: 403 });
		}
		if (!port.watch) return new Response(null, { status: 406 });
		if (body.update !== undefined) return new Response(null, { status: 400 });
		if (body.generation !== port.watch.generation)
			return new Response(null, { status: 409 });
		return stream(signal, port.watch.listen, body.stateVector);
	};
}

function stream(
	request: AbortSignal,
	watch: NonNullable<DocumentPort['watch']>['listen'],
	vector: string,
) {
	const stop = new AbortController();
	const signal = AbortSignal.any([request, stop.signal]);
	const encoder = new TextEncoder();
	const body = new ReadableStream<Uint8Array>(
		{
			start(controller) {
				const abort = () => {
					controller.error(request.reason);
					stop.abort();
				};
				request.addEventListener('abort', abort, { once: true });
				stop.signal.addEventListener(
					'abort',
					() => request.removeEventListener('abort', abort),
					{ once: true },
				);
				const emit = (change: { update: string }) => {
					if (signal.aborted) return;
					if (
						change.update.length > encodedLimit ||
						(controller.desiredSize ?? 0) <= 0
					) {
						controller.error(
							new Error('Watch fell behind; resume by exchange'),
						);
						stop.abort();
						return;
					}
					controller.enqueue(
						encoder.encode(JSON.stringify({ update: change.update }) + '\n'),
					);
				};
				watch(vector, emit, signal)
					.then(
						() => {
							if (!stop.signal.aborted) controller.close();
						},
						(error) => controller.error(error),
					)
					.finally(() => stop.abort());
			},
			cancel: () => stop.abort(),
		},
		{
			highWaterMark: encodedLimit + 4096,
			size: (chunk) => chunk?.byteLength ?? 0,
		},
	);
	return new Response(body, {
		headers: {
			'content-type': 'application/x-ndjson',
			'cache-control': 'no-store',
		},
	});
}
