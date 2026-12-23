import * as Y from '@y/y';

import { type Approval, localStore, type Store } from './document.js';
import { documentLimit } from './limits.js';
import type { LocalDocument } from './local.js';
import type { Exchange } from './sync.js';
import { errors } from './transport.js';

// The capability is carried by a connection, never by an editor or a URL.
export const destination = Symbol('account');
export type AccountPeer = {
	readonly [destination]: {
		readonly id: string;
		readonly signal: AbortSignal;
		readonly exchange: (name: string) => Exchange;
		readonly readOnly: boolean;
	};
};

export function accountPeer(
	id: string,
	signal: AbortSignal,
	exchange: (name: string) => Exchange,
	readOnly = false,
): AccountPeer {
	return { [destination]: Object.freeze({ id, signal, exchange, readOnly }) };
}

export class ConfirmationRequired extends Error {
	override readonly name = 'ConfirmationRequired';
	constructor(readonly approve: () => Promise<void>) {
		super(
			'Combining this device’s data with this account can share its entire history. Confirm before continuing.',
		);
	}
}

// Browser stores take a cross-tab Web Lock. A Bun store has an exclusive
// process lock, but two tasks in that process can still race.
const pending = new WeakMap<Store, Promise<void>>();
const memory = new WeakMap<Store, Approval>();
function locked(
	store: Store,
	signal: AbortSignal,
	action: () => Promise<void>,
) {
	if (store.approval?.run) return store.approval.run(action, signal);
	const next = (pending.get(store) ?? Promise.resolve()).then(action);
	pending.set(
		store,
		next.catch(() => {}),
	);
	return next;
}

export async function withAccount(
	local: LocalDocument,
	account: AccountPeer,
	abort: AbortSignal,
	push: boolean,
	run: (exchange: Exchange, signal: AbortSignal) => Promise<void>,
) {
	const target = account[destination];
	if (target.readOnly)
		throw Object.assign(Error('Use a read-only snapshot.'), {
			name: 'AccessDenied',
		});
	const { store, lifetime } = localStore(local);
	const signal = AbortSignal.any([abort, target.signal, lifetime]);
	async function read() {
		signal.throwIfAborted();
		await local.committed();
		const choice = store.approval
			? await store.approval.read()
			: memory.get(store);
		signal.throwIfAborted();
		return choice;
	}
	async function remember(onlyIfEmpty: boolean) {
		const choice = { destination: target.id, revision: crypto.randomUUID() };
		if (store.approval) return store.approval.write(choice, onlyIfEmpty);
		memory.set(store, choice);
		return true;
	}
	function confirmation(previous: Approval | undefined) {
		let used = false;
		return new ConfirmationRequired(async () => {
			if (used) throw Error('Approval already used.');
			used = true;
			await locked(store, signal, async () => {
				if ((await read())?.revision !== previous?.revision)
					throw Error('Destination changed. Check again.');
				await remember(false);
			});
		});
	}
	return locked(store, signal, async () => {
		const previous = await read();
		if (previous?.destination !== target.id) {
			// Deleting the last visible row still leaves history to send.
			const fresh =
				!previous &&
				Y.decodeStateVector(Y.encodeStateVector(store.doc)).size === 0;
			if (!fresh || !(await remember(true))) throw confirmation(previous);
		}
		signal.throwIfAborted();
		if (push && local.encodedSize() > documentLimit) {
			const { error } = errors.DocumentTooLarge();
			throw Object.assign(Error(error.message), error);
		}
		await run(target.exchange(local.name), signal);
	});
}
