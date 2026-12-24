import { defineErrors, type InferErrors } from 'wellcrafted/error';
import { Ok, type Result } from 'wellcrafted/result';

import { modelErrors, modelMethods, type Reply } from './model.js';

const cloud = 'https://auth.epicenter.so';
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
	Disconnected: () => ({ message: 'This connection is closed.' }),
});
type Approval<T> = Promise<Result<T, InferErrors<typeof accessErrors>>>;
type Access = 'data' | 'intelligence';

type Open<T> = (
	send: (url: string, init: RequestInit) => Promise<Response>,
	signal: AbortSignal,
) => T;

// Name the recursive return type so emitted declarations keep it after renewal.
export type Library<T> = T & {
	readonly id: string;
	readonly accountURL: string;
	readonly expires: number;
	disconnect(): void;
	intelligence(): Approval<ApprovedModel>;
	reconnect(): Approval<Library<T>>;
};

export type ApprovedModel = Intelligence & {
	readonly id: string;
	reconnect(): Approval<ApprovedModel>;
};

type Grant = {
	grantId?: string;
	remembered?: boolean;
	id: string;
	token: string;
	expires: number;
	data: boolean;
	intelligence?: { provider: string; dailyLimit: number; audio: boolean };
};
export type Intelligence = ReturnType<typeof modelMethods> & {
	provider: string;
	dailyLimit: number;
	transcribe?: (audio: ArrayBuffer, language?: string) => Reply<string>;
};

// Call from a user gesture. The opener and the consent page each verify
// the other window. A credential never travels in a URL or browser storage.
async function approve(
	origin: string,
	access: Access,
	renew?: string,
): Approval<Grant> {
	try {
		const popup = window.open(
			origin + '/connect',
			'_blank',
			'popup,width=480,height=680',
		);
		if (!popup) return accessErrors.PopupBlocked();
		return await new Promise<Awaited<Approval<Grant>>>((resolve) => {
			const finish = () => {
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
						{ type: 'epicenter:connect', access, ...(renew && { renew }) },
						origin,
					);
				if (event.data?.type !== 'epicenter:connected') return;
				finish();
				const { data, intelligence, token, expires } = event.data;
				if (
					typeof event.data.id !== 'string' ||
					!/^app-[a-f0-9]{32}$/.test(event.data.id) ||
					data !== (access === 'data') ||
					!!intelligence !== (access === 'intelligence') ||
					typeof token !== 'string' ||
					!token ||
					!Number.isFinite(expires) ||
					expires <= Date.now() ||
					(intelligence &&
						(typeof intelligence.provider !== 'string' ||
							!Number.isFinite(intelligence.dailyLimit) ||
							typeof intelligence.audio !== 'boolean'))
				) {
					return resolve(accessErrors.AccessDenied());
				}
				resolve(Ok(event.data as Grant));
			}
			window.addEventListener('message', receive);
		});
	} catch {
		return accessErrors.PopupBlocked();
	}
}

function issuerOrigin(issuer: string) {
	if (typeof issuer !== 'string') return;
	return URL.parse(issuer)?.origin;
}

export async function connectWith<T>(handles: Open<T>, issuer = cloud) {
	const origin = issuerOrigin(issuer);
	if (!origin) return accessErrors.InvalidIssuer();
	const grant = await approve(origin, 'data');
	if (grant.error) return grant;
	return Ok(space(handles, origin, grant.data.id, grant.data).library);
}

/** Approve model use without requesting any access to the site's data. */
export async function intelligence(issuer = cloud) {
	const origin = issuerOrigin(issuer);
	if (!origin) return accessErrors.InvalidIssuer();
	const grant = await approve(origin, 'intelligence');
	if (grant.error) return grant;
	return space(() => ({}), origin, grant.data.id).approvedModel(grant.data);
}

function space<T>(
	handles: Open<T>,
	origin: string,
	id: string,
	initial?: Grant,
) {
	if (!/^app-[a-f0-9]{32}$/.test(id)) throw Error('Invalid app space.');
	const lifetime = new AbortController();
	const { signal } = lifetime;
	// Renew only the same remembered decision. A revoked or replaced grant
	// requires an explicit connection. Never replay an operation after sending it.
	const renewals = new WeakMap<Grant, Promise<boolean>>();
	function renew(current: Grant) {
		const pending = renewals.get(current);
		if (pending) return pending;
		if (
			current.remembered !== true ||
			typeof current.grantId !== 'string' ||
			!current.grantId
		)
			return false;
		const attempt = approve(
			origin,
			current.data ? 'data' : 'intelligence',
			current.grantId,
		)
			.then(({ data: next }) => {
				if (
					!next ||
					signal.aborted ||
					next.id !== id ||
					next.grantId !== current.grantId ||
					next.remembered !== true ||
					next.intelligence?.provider !== current.intelligence?.provider ||
					next.intelligence?.audio !== current.intelligence?.audio ||
					next.intelligence?.dailyLimit !== current.intelligence?.dailyLimit ||
					current !== (current.data ? dataGrant : modelGrant)
				)
					return false;
				current.token = next.token;
				current.expires = next.expires;
				return true;
			})
			.finally(() => renewals.delete(current));
		renewals.set(current, attempt);
		return attempt;
	}
	async function send(
		op: string,
		init: RequestInit,
		current: Grant | undefined,
	) {
		if (init.signal?.aborted) throw init.signal.reason;
		if (!current || signal.aborted) return new Response(null, { status: 403 });
		if (current.expires <= Date.now() && !(await renew(current)))
			return new Response(null, { status: 403 });
		return fetch(origin + '/v1/' + op, {
			...init,
			signal: init.signal ? AbortSignal.any([signal, init.signal]) : signal,
			credentials: 'omit',
			redirect: 'error',
			headers: { ...init.headers, authorization: 'Bearer ' + current.token },
		});
	}
	let dataGrant = initial;
	let modelGrant: Grant | undefined;
	const client = handles(async (op, init) => {
		const current = dataGrant;
		const response = await send(op, init, current);
		if ([401, 403].includes(response.status) && dataGrant === current)
			dataGrant = undefined;
		return response;
	}, signal);
	function model(
		current: Grant,
		info: NonNullable<Grant['intelligence']>,
	): Intelligence {
		// Bind this model to exactly the approval the user saw. A cached model
		// must never redirect a prompt to a different provider after reconnect.
		async function request(op: string, init: RequestInit) {
			try {
				const response = await send(
					op,
					{ method: 'POST', ...init },
					current === modelGrant ? current : undefined,
				);
				if ([401, 403].includes(response.status)) {
					if (current === modelGrant) modelGrant = undefined;
					return modelErrors.ApprovalExpired();
				}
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
			} catch {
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

	function approvedModel(grant: Grant): Awaited<Approval<ApprovedModel>> {
		if (signal.aborted) return accessErrors.Disconnected();
		if (grant.id !== id) return accessErrors.AccountMismatch();
		if (!grant.intelligence) return accessErrors.AccessDenied();
		modelGrant = grant;
		return Ok({
			...model(grant, grant.intelligence),
			id,
			reconnect: requestModel,
		});
	}
	async function requestModel() {
		if (signal.aborted) return accessErrors.Disconnected();
		const grant = await approve(origin, 'intelligence');
		return grant.error ? grant : approvedModel(grant.data);
	}

	const library: Library<T> = {
		...client,
		id,
		accountURL: origin + '/#' + id,
		get expires() {
			return dataGrant?.expires ?? 0;
		},
		intelligence: requestModel,
		disconnect() {
			lifetime.abort();
			dataGrant = undefined;
			modelGrant = undefined;
		},
		async reconnect() {
			if (signal.aborted) return accessErrors.Disconnected();
			const grant = await approve(origin, 'data');
			if (grant.error) return grant;
			if (signal.aborted) return accessErrors.Disconnected();
			if (grant.data.id !== id) return accessErrors.AccountMismatch();
			dataGrant = grant.data;
			return Ok(library);
		},
	};
	return { library, approvedModel };
}
