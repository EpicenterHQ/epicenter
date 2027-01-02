import { fromBase64 } from 'lib0/buffer';
import { Err } from 'wellcrafted/result';

import { exchangeRequest } from './exchange-request.js';
import { documentLimit, encodedLimit } from './limits.js';
import {
	type Change,
	documentEndpoint,
	type Exchange,
	type SyncError,
	type Watch,
} from './sync.js';
import { errors, isChange, operations } from './transport.js';

// One reply parser, size policy and failure vocabulary for Cloud and fixed URLs.
export function documentExchange(
	call: ReturnType<typeof operations>,
	{ name, generation }: { name?: string; generation?: number },
): Exchange<SyncError> {
	return async (input, { signal }) => {
		if (
			input.update &&
			(input.update.length > encodedLimit ||
				fromBase64(input.update).length > documentLimit)
		)
			return errors.DocumentTooLarge();
		const result = await call(
			name,
			'sync',
			input,
			(value): value is Change =>
				isChange(value) &&
				(generation === undefined ||
					('generation' in value && value.generation === generation)),
			{ signal },
		);
		if (
			result.error?.name === 'MissingRecord' ||
			result.error?.name === 'Unconfirmed'
		)
			return errors.SyncFailed();
		if (result.error) return Err(result.error);
		if (
			result.data.update.length > encodedLimit ||
			result.data.stateVector.length > encodedLimit ||
			fromBase64(result.data.update).length > documentLimit
		)
			return errors.DocumentTooLarge();
		return result;
	};
}

/** For connection adapters. send targets exactly one authorized document.
 * The issuer supplies a stable, owner-scoped document identity, never a display name.
 * A reset requires a fresh replica. Retrying must not choose a new generation. */
export function httpDocument(
	send: (init: RequestInit) => Promise<Response>,
	{
		destination,
		generation,
		...access
	}: Omit<Parameters<typeof documentEndpoint>[0], 'exchange' | 'watch'> & {
		generation: number;
	},
) {
	if (!Number.isSafeInteger(generation) || generation < 1 || !destination.id)
		throw Error('Expected document identity and generation');
	const call = operations(async (_, input, signal) => {
		if (input.generation !== undefined && input.generation !== generation)
			throw Error('Unexpected generation');
		return send({ ...exchangeRequest({ ...input, generation }), signal });
	});
	// The optional stream is a read on the same authorized connection. Only
	// keepSynced opens it. If unsupported, ordinary exchange handles both directions.
	let declined = false;
	const watch: Watch = async ({ stateVector }, { signal, onUpdate }) => {
		if (declined) return;
		const init = exchangeRequest({ stateVector, format: 'yjs', generation });
		const headers = new Headers(init.headers);
		headers.set('accept', 'application/x-ndjson');
		const response = await send({ ...init, headers, signal });
		if (response.status === 406) declined = true;
		if (
			!response.ok ||
			!response.body ||
			response.headers.get('content-type')?.split(';')[0] !==
				'application/x-ndjson'
		) {
			await response.body?.cancel();
			return;
		}
		const reader = response.body.getReader();
		const cancel = () => {
			void reader.cancel().catch(() => {});
		};
		signal.addEventListener('abort', cancel, { once: true });
		const decoder = new TextDecoder();
		let pending = '';
		try {
			while (!signal.aborted) {
				const { done, value } = await reader.read();
				if (done || signal.aborted) return;
				const lines = (pending + decoder.decode(value, { stream: true })).split(
					'\n',
				);
				pending = lines.pop()!;
				if (pending.length > 2 * encodedLimit + 4096)
					throw Error('Watch frame too large');
				for (const line of lines) {
					if (signal.aborted) return;
					if (line.length > 2 * encodedLimit + 4096)
						throw Error('Watch frame too large');
					const event: unknown = JSON.parse(line);
					if (
						!event ||
						typeof event !== 'object' ||
						!('update' in event) ||
						typeof event.update !== 'string' ||
						event.update.length > encodedLimit ||
						fromBase64(event.update).length > documentLimit
					)
						throw Error('Invalid document update');
					onUpdate({ update: event.update });
				}
			}
		} finally {
			signal.removeEventListener('abort', cancel);
			await reader.cancel().catch(() => {});
		}
	};
	return documentEndpoint({
		...access,
		destination: {
			server: destination.server,
			id: JSON.stringify([destination.id, generation]),
		},
		exchange: documentExchange(call, { generation }),
		watch,
	});
}
