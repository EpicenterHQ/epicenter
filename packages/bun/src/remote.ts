import { type Exchange, pull, type SyncError } from '@epicenter/browser';
import {
	accountPeer,
	checkName,
	cloudErrors,
	complete,
	documentErrors,
	documentLimit,
	documentNames,
	encodedLimit,
	isChange,
	isInventory,
	isPage,
	validName,
} from '@epicenter/browser/internal/document';
import { openGrant } from '@epicenter/core/cloud';
import * as Y from '@y/y';
import { Ok } from 'wellcrafted/result';

import { createMemoryDocument } from './local.js';

const denied = () =>
	cloudErrors.AccessDenied(
		'Check your account, origin and permission. Sign in again if access expired.',
	);

function mapFailure(error: { name: string; message: string }, push = false) {
	switch (error.name) {
		case 'NotStarted':
		case 'AccessDenied':
			return denied();
		case 'DocumentTooLarge':
			return cloudErrors.DocumentTooLarge();
		case 'DocumentInvalid':
			return cloudErrors.DocumentInvalid(
				'key' in error && typeof error.key === 'string' ? error.key : null,
			);
		case 'Refused':
			return cloudErrors.Refused(
				'status' in error && typeof error.status === 'number'
					? error.status
					: error.message,
			);
		default:
			return push
				? cloudErrors.SyncFailed(error.message)
				: cloudErrors.ReadFailed(error.message);
	}
}

export type Destination = Parameters<typeof openGrant>[0];
export async function connectWith(
	destination: Destination,
	authorize: typeof openGrant,
) {
	const { data: grant, error } = await authorize(destination);
	if (error) return mapFailure(error);
	if (!/^app-[a-f0-9]{32}$/.test(grant.app)) return denied();
	const { access, call } = grant;
	function exchange(name: string): Exchange<SyncError> {
		checkName(name);
		return async (input, { signal }) => {
			signal.throwIfAborted();
			const push = input.update !== undefined;
			if (push && access !== 'edit') return denied();
			const { data, error } = await call(push ? 'sync' : 'pull', {
				...input,
				collection: name,
			});
			signal.throwIfAborted();
			if (error) return mapFailure(error, push);
			if (!isChange(data))
				return push
					? cloudErrors.SyncFailed()
					: cloudErrors.ReadFailed('Could not read the document.');
			return Ok({ stateVector: data.stateVector, update: data.update });
		};
	}
	const controller = new AbortController();
	const { signal } = controller;
	async function markdownSnapshot(name: string) {
		if (signal.aborted) return cloudErrors.Aborted();
		if (!validName(name)) return documentErrors.InvalidDocumentName();
		const copy = createMemoryDocument(name);
		const result = await pull(copy, exchange(name), signal);
		if (result.error) {
			await copy.close();
			return result;
		}
		const { get, entries, encodedSize, materialize } = copy;
		// A read-only memory snapshot has no writes to flush. Revoking
		// the handle and its subscriptions is synchronous.
		const close = () => {
			void copy.close();
		};
		return Ok({
			name,
			get,
			entries,
			encodedSize,
			close,
			materialize,
			[Symbol.dispose]: close,
		});
	}
	// GET returns a complete board at its current generation. Never attach an
	// existing draft to it or construct a Markdown editor to read a board.
	async function yjsSnapshot(name: string) {
		if (signal.aborted) return cloudErrors.Aborted();
		if (!validName(name)) return documentErrors.InvalidDocumentName();
		const { data, error } = await call('document', { collection: name });
		if (signal.aborted) return cloudErrors.Aborted();
		if (error) return mapFailure(error);
		if (
			!data ||
			typeof data !== 'object' ||
			!('name' in data) ||
			data.name !== name ||
			!('format' in data) ||
			data.format !== 'yjs' ||
			!('state' in data) ||
			typeof data.state !== 'string' ||
			!('generation' in data) ||
			typeof data.generation !== 'number' ||
			!Number.isSafeInteger(data.generation) ||
			data.generation < 1
		)
			return cloudErrors.ReadFailed('Expected a Yjs snapshot.');
		if (data.state.length > encodedLimit) return cloudErrors.DocumentTooLarge();
		try {
			const state = Buffer.from(data.state, 'base64');
			if (state.length > documentLimit) return cloudErrors.DocumentTooLarge();
			if (!state.length || state.toString('base64') !== data.state)
				throw Error('Invalid snapshot.');
			const doc = Y.createDocFromUpdateV2(state);
			try {
				complete(doc);
			} finally {
				doc.destroy();
			}
			return Ok({
				name,
				generation: data.generation,
				state: state as Uint8Array,
			});
		} catch {
			return cloudErrors.ReadFailed('Invalid Yjs snapshot.');
		}
	}
	function snapshot(
		name: string,
		format: 'yjs',
	): ReturnType<typeof yjsSnapshot>;
	function snapshot(name: string): ReturnType<typeof markdownSnapshot>;
	function snapshot(name: string, format?: 'yjs') {
		return format === 'yjs' ? yjsSnapshot(name) : markdownSnapshot(name);
	}
	return Ok(
		Object.assign(accountPeer(signal, exchange, access !== 'edit'), {
			access,
			disconnect() {
				controller.abort();
			},
			async changes(after = 0, limit = 100) {
				if (signal.aborted) return cloudErrors.Aborted();
				const { data, error } = await call('documents', { after, limit });
				if (signal.aborted) return cloudErrors.Aborted();
				if (error) return mapFailure(error);
				if (!isPage(data))
					return cloudErrors.ReadFailed('Invalid document page.');
				return Ok(data);
			},
			async documents() {
				if (signal.aborted) return cloudErrors.Aborted();
				const { data, error } = await call('collections', {});
				if (signal.aborted) return cloudErrors.Aborted();
				if (error) return mapFailure(error);
				if (!isInventory(data))
					return cloudErrors.ReadFailed('Invalid document inventory.');
				return Ok(documentNames(data));
			},
			snapshot,
		}),
	);
}

/** Verify the CLI grant once. Connecting performs no document I/O. */
export function connect(destination: Destination) {
	return connectWith(destination, openGrant);
}
