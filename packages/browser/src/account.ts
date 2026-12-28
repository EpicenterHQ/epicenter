import { defineErrors, type InferErrors } from 'wellcrafted/error';
import { Err, Ok, type Result } from 'wellcrafted/result';

import { modelErrors, modelMethods, type Reply } from './model.js';
import { ConnectionRequired } from './transport.js';

export const cloud = 'https://auth.epicenter.so';
const accessErrors = defineErrors({
	InvalidIssuer: () => ({ message: 'Invalid access request.' }),
	PopupBlocked: () => ({ message: 'Allow the sign-in window to connect.' }),
	ApprovalCancelled: () => ({ message: 'No new access granted.' }),
	AccessDenied: () => ({
		message: 'Epicenter did not approve the requested access.',
	}),
	AccountMismatch: () => ({
		message:
			'Reconnect with the original account or use connect() to switch accounts.',
	}),
	OfferChanged: () => ({
		message: 'Intelligence changed. Choose the provider again.',
	}),
	Disconnected: () => ({ message: 'This connection is closed.' }),
});
export type Approval<T, E = never> = Promise<
	Result<T, InferErrors<typeof accessErrors> | E>
>;
type Access = 'data' | 'intelligence';

type Open<T> = (
	send: (url: string, init: RequestInit) => Promise<Response>,
	signal: AbortSignal,
) => T;

type Connected<T> = T & {
	readonly id: string;
	disconnect(): void;
	/** Call from a Reconnect button. Never retries previously attempted work. */
	reconnect(): Approval<Connected<T>>;
};

type Grant = {
	grantId?: string;
	id: string;
	token: string;
	expires: number;
	data: boolean;
	intelligence?: {
		id?: string;
		provider: string;
		dailyLimit: number;
		audio: boolean;
	};
};
type Model = ReturnType<typeof modelMethods> & {
	provider: string;
	dailyLimit: number;
	transcribe?: (audio: ArrayBuffer, language?: string) => Reply<string>;
};

export type IntelligenceUnavailable = {
	name: 'IntelligenceUnavailable';
	message: string;
};
type Pair = { data: Grant; intelligence: Grant };

function validGrant(value: unknown, access: Access): value is Grant {
	if (!value || typeof value !== 'object') return false;
	const { id, data, intelligence, token, expires } = value as Grant;
	return (
		typeof id === 'string' &&
		/^app-[a-f0-9]{32}$/.test(id) &&
		data === (access === 'data') &&
		typeof token === 'string' &&
		token.length > 0 &&
		Number.isFinite(expires) &&
		expires > Date.now() &&
		(data
			? intelligence == null
			: typeof intelligence?.provider === 'string' &&
				Number.isFinite(intelligence.dailyLimit) &&
				typeof intelligence.audio === 'boolean')
	);
}

// Call from a user gesture. The opener and the consent page each verify
// the other window. A credential never travels in a URL or browser storage.
function approve(
	origin: string,
	access: Access,
	signal?: AbortSignal,
): Approval<Grant>;
function approve(
	origin: string,
	access: 'both',
): Approval<Pair, IntelligenceUnavailable>;
async function approve(
	origin: string,
	access: Access | 'both',
	signal?: AbortSignal,
): Approval<Grant | Pair, IntelligenceUnavailable> {
	try {
		const popup = window.open(
			origin + '/connect',
			'_blank',
			'popup,width=480,height=680',
		);
		if (!popup) return accessErrors.PopupBlocked();
		return await new Promise<
			Awaited<Approval<Grant | Pair, IntelligenceUnavailable>>
		>((resolve) => {
			function cancel() {
				finish();
				popup?.close();
				resolve(accessErrors.Disconnected());
			}
			signal?.addEventListener('abort', cancel, { once: true });
			const finish = () => {
				signal?.removeEventListener('abort', cancel);
				clearInterval(timer);
				window.removeEventListener('message', receive);
			};
			const timer = setInterval(() => {
				if (popup.closed) {
					finish();
					resolve(accessErrors.ApprovalCancelled());
				}
			}, 500);
			function receive(event: MessageEvent) {
				if (event.source !== popup || event.origin !== origin) return;
				if (event.data === 'epicenter:ready')
					return popup?.postMessage(
						{ type: 'epicenter:connect', access },
						origin,
					);
				if (
					access === 'both' &&
					event.data?.type === 'epicenter:intelligence-unavailable'
				) {
					finish();
					return resolve(
						Err({
							name: 'IntelligenceUnavailable',
							message: 'Intelligence is unavailable for this account.',
						}),
					);
				}
				if (event.data?.type !== 'epicenter:connected') return;
				finish();
				const { grants } = event.data;
				if (access !== 'both') {
					return resolve(
						grants === undefined && validGrant(event.data, access)
							? Ok(event.data)
							: accessErrors.AccessDenied(),
					);
				}
				const data = grants?.data;
				const intelligence = grants?.intelligence;
				if (
					!validGrant(data, 'data') ||
					!validGrant(intelligence, 'intelligence') ||
					Object.keys(grants).length !== 2 ||
					'token' in event.data ||
					'data' in event.data ||
					'intelligence' in event.data ||
					data.id !== intelligence.id ||
					data.token === intelligence.token ||
					typeof data.grantId !== 'string' ||
					!data.grantId ||
					typeof intelligence.grantId !== 'string' ||
					!intelligence.grantId ||
					data.grantId === intelligence.grantId
				)
					return resolve(accessErrors.AccessDenied());
				resolve(Ok({ data, intelligence }));
			}
			window.addEventListener('message', receive);
		});
	} catch {
		return accessErrors.PopupBlocked();
	}
}

function issuerOrigin(issuer: string) {
	if (typeof issuer !== 'string') return;
	const url = URL.parse(issuer);
	if (!url || url.username || url.password || url.href !== url.origin + '/')
		return;
	const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
	if (url.protocol === 'https:' || (local && url.protocol === 'http:'))
		return url.origin;
}

function library<T>(handles: Open<T>, origin: string, grant: Grant) {
	return connection(origin, 'data', grant, (send, signal) => ({
		...handles(send, signal),
		accountURL: origin + '/#' + grant.id,
	}));
}

function intelligenceHandle(origin: string, grant: Grant) {
	return connection(origin, 'intelligence', grant, (send) =>
		model(send, grant.intelligence!),
	);
}

export async function connectWith<T>(
	handles: Open<T>,
	issuer = cloud,
): Approval<Connected<T & { accountURL: string }>> {
	const origin = issuerOrigin(issuer);
	if (!origin) return accessErrors.InvalidIssuer();
	const result = await approve(origin, 'data');
	return result.error ? result : Ok(library(handles, origin, result.data));
}

/** Approve model use independently of any library. */
export async function intelligence(issuer = cloud): Approval<Connected<Model>> {
	const origin = issuerOrigin(issuer);
	if (!origin) return accessErrors.InvalidIssuer();
	const result = await approve(origin, 'intelligence');
	return result.error ? result : Ok(intelligenceHandle(origin, result.data));
}

export async function both<T>(handles: Open<T>, issuer: string) {
	const origin = issuerOrigin(issuer);
	if (!origin) return accessErrors.InvalidIssuer();
	const result = await approve(origin, 'both');
	if (result.error) return result;
	return Ok({
		data: library(handles, origin, result.data.data),
		intelligence: intelligenceHandle(origin, result.data.intelligence),
	});
}

type Send = (op: string, init: RequestInit) => Promise<Response>;

// Each handle owns its credential and renews only its original permission.
function connection<T>(
	origin: string,
	access: Access,
	first: Grant,
	open: (send: Send, signal: AbortSignal) => T,
): Connected<T> {
	const { id, intelligence: offer } = first;
	const lifetime = new AbortController();
	const { signal } = lifetime;
	let current: Grant | undefined = first;
	let pending: Approval<Connected<T>> | undefined;

	const send: Send = async (op, init) => {
		signal.throwIfAborted();
		init.signal?.throwIfAborted();
		const grant = current;
		if (!grant || grant.expires <= Date.now()) throw new ConnectionRequired();
		const response = await fetch(origin + '/v1/' + op, {
			...init,
			signal: init.signal ? AbortSignal.any([signal, init.signal]) : signal,
			credentials: 'omit',
			redirect: 'error',
			headers: { ...init.headers, authorization: 'Bearer ' + grant.token },
		});
		// A late rejection of the old credential cannot invalidate a new connection.
		if (response.status === 401) {
			if (grant === current) current = undefined;
			throw new ConnectionRequired();
		}
		return response;
	};
	async function reconnect(): Approval<Connected<T>> {
		if (signal.aborted) return accessErrors.Disconnected();
		if (pending) return pending;
		pending = approve(origin, access, signal)
			.then((next): Awaited<Approval<Connected<T>>> => {
				if (next.error) return next;
				if (signal.aborted) return accessErrors.Disconnected();
				if (next.data.id !== id) return accessErrors.AccountMismatch();
				const info = next.data.intelligence;
				if (
					info?.id !== offer?.id ||
					info?.provider !== offer?.provider ||
					info?.audio !== offer?.audio
				)
					return accessErrors.OfferChanged();
				// The allowance can change without changing the approved provider.
				if (info) Object.assign(connection, { dailyLimit: info.dailyLimit });
				current = next.data;
				return Ok(connection);
			})
			.finally(() => {
				pending = undefined;
			});
		return pending;
	}
	const connection: Connected<T> = {
		...open(send, signal),
		id,
		reconnect,
		disconnect() {
			current = undefined;
			lifetime.abort();
		},
	};
	return connection;
}

function model(send: Send, info: NonNullable<Grant['intelligence']>): Model {
	async function request(op: string, init: RequestInit) {
		try {
			const response = await send(op, { method: 'POST', ...init });
			if (response.status === 403) return modelErrors.AccessDenied();
			if (response.status === 429) return modelErrors.DailyLimitReached();
			if (response.status === 422) return modelErrors.NoSpeech();
			if (response.status === 413) return modelErrors.InputTooLarge();
			if (!response.ok) return modelErrors.RequestFailed();
			const result: unknown = await response.json();
			const choice = (
				result as {
					choices?: {
						message?: { content?: unknown };
						finish_reason?: string;
					}[];
				}
			)?.choices?.[0];
			return choice?.finish_reason === 'stop' &&
				typeof choice.message?.content === 'string'
				? Ok(choice.message.content)
				: modelErrors.IncompleteReply();
		} catch (error) {
			if (error instanceof ConnectionRequired)
				return modelErrors.NeedsConnection();
			return modelErrors.Interrupted();
		}
	}
	return {
		provider: info.provider,
		dailyLimit: info.dailyLimit,
		...modelMethods(
			async ({ instructions, messages, schema, signal, onDelta }) => {
				const prompt = schema
					? instructions + '\nReturn JSON matching ' + JSON.stringify(schema)
					: instructions;
				const answer = await request('chat/completions', {
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({
						model: 'default',
						messages: prompt
							? [{ role: 'system', content: prompt }, ...messages]
							: messages,
						response_format: { type: schema ? 'json_object' : 'text' },
					}),
					signal: AbortSignal.any([signal, AbortSignal.timeout(65000)]),
				});
				if (!answer.error) onDelta?.(answer.data);
				return answer;
			},
		),
		transcribe: undefined,
	};
}
