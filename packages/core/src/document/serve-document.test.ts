import { expect, test } from 'bun:test';

import { encodedLimit } from './limits.js';
import { type DocumentPort, serveDocument } from './serve-document.js';

const handlerFor = (port: DocumentPort) => (request: Request) =>
	serveDocument(request, port);

const pull = { format: 'yjs', stateVector: 'AA==', generation: 1 };
function post(body: RequestInit['body'], watch = false) {
	return new Request('https://home.test/board', {
		method: 'POST',
		body,
		headers: {
			'content-type': 'application/json',
			accept: watch ? 'application/x-ndjson' : 'application/json',
		},
	});
}

test('generation, shape and bytes are checked before opening a watch or writing', async () => {
	const unexpected = async (): Promise<never> => {
		throw Error('should not dispatch');
	};
	const serve = handlerFor({
		exchange: unexpected,
		watch: { generation: 1, listen: unexpected },
	});
	for (const body of [
		{ ...pull, unknown: 1 },
		{ ...pull, generation: 1.5 },
		{ ...pull, update: 'AA==' },
	])
		expect((await serve(post(JSON.stringify(body), true))).status).toBe(400);
	expect(
		(await serve(post(JSON.stringify({ ...pull, generation: 2 }), true)))
			.status,
	).toBe(409);
	let cancelled = false;
	const bytes = new Uint8Array(encodedLimit);
	const body = new ReadableStream({
		pull(c) {
			c.enqueue(bytes);
		},
		cancel() {
			cancelled = true;
		},
	});
	expect((await serve(post(body))).status).toBe(413);
	expect(cancelled).toBe(true);
});

test('read-only access is enforced by the server, not just by the SDK', async () => {
	let calls = 0;
	const serve = handlerFor({
		readOnly: true,
		async exchange() {
			calls++;
			return new Response(null, { status: 200 });
		},
	});
	expect((await serve(post(JSON.stringify(pull)))).status).toBe(200);
	expect(
		(await serve(post(JSON.stringify({ ...pull, update: 'AA==' })))).status,
	).toBe(403);
	expect(calls).toBe(1);
});

test('revocation interrupts a stalled upload and suppresses a delayed reply', async () => {
	const upload = new AbortController();
	const handler = handlerFor({
		signal: upload.signal,
		async exchange() {
			throw Error('unexpected');
		},
	});
	const pending = handler(post(new ReadableStream()));
	upload.abort();
	expect((await pending).status).toBe(403);
	const grant = new AbortController();
	const serve = handlerFor({
		signal: grant.signal,
		async exchange(_, signal) {
			grant.abort();
			expect(signal.aborted).toBe(true);
			return new Response('private');
		},
	});
	const reply = await serve(post(JSON.stringify(pull)));
	expect(reply.status).toBe(403);
	expect(await reply.text()).toBe('');
});

test('revocation ends an open subscription and discards queued changes', async () => {
	const grant = new AbortController();
	let stopped = false;
	const serve = handlerFor({
		signal: grant.signal,
		async exchange() {
			throw Error('unexpected');
		},
		watch: {
			generation: 1,
			async listen(_, emit, signal) {
				emit({ update: 'AA==' });
				await new Promise<void>((resolve) =>
					signal.addEventListener(
						'abort',
						() => {
							stopped = true;
							resolve();
						},
						{ once: true },
					),
				);
			},
		},
	});
	const response = await serve(post(JSON.stringify(pull), true));
	expect(response.status).toBe(200);
	grant.abort(Error('revoked'));
	expect(stopped).toBe(true);
	await expect(response.text()).rejects.toThrow('revoked');
	expect((await serve(post(JSON.stringify(pull), true))).status).toBe(403);
});
