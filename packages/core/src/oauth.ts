import * as oauth from 'oauth4webapi';
import { defineErrors, type InferErrors } from 'wellcrafted/error';
import { Err, Ok, type Result } from 'wellcrafted/result';

import { handles } from './document/cloud-client.js';
import { ConnectionRequired } from './document/transport.js';
import { modelErrors, modelMethods, type Reply } from './model.js';

const hosted = 'https://auth.epicenter.so';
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
type Access = 'data' | 'intelligence' | 'data intelligence';

type Connected<T> = T & {
	readonly id: string;
	disconnect(): void;
	/** Call from a Reconnect button. Never retries previously attempted work. */
	reconnect(): Approval<Connected<T>>;
};

type Grant = {
	modelId?: string;
	spaceId?: string;
	name?: string;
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
type Service = ReturnType<typeof modelMethods> & {
	provider: string;
	dailyLimit: number;
	transcribe?: (audio: ArrayBuffer, language?: string) => Reply<string>;
};

function issuerOrigin(issuer: string) {
	if (typeof issuer !== 'string') return;
	const url = URL.parse(issuer);
	if (!url || url.username || url.password || url.href !== url.origin + '/')
		return;
	const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
	if (url.protocol === 'https:' || (local && url.protocol === 'http:'))
		return url.origin;
}

export type Registration = { clientId: string; server?: string };
export type Callback = {
	redirect: string;
	receive(url: string, signal: AbortSignal): Promise<URL | null>;
	close(): void;
};
type Begin<T> = (options: T, issuer: string) => Callback | null;

async function authorize(
	issuer: string,
	client_id: string,
	scope: Access,
	callback: Callback,
	signal: AbortSignal,
): Promise<Grant | null> {
	const base = issuer + '/api/auth/oauth2/';
	const as = {
		issuer: issuer + '/api/auth',
		authorization_response_iss_parameter_supported: true,
		token_endpoint: base + 'token',
	};
	const client = { client_id };
	const resource = issuer + '/v1';
	const redirect_uri = callback.redirect;
	const verifier = oauth.generateRandomCodeVerifier();
	const state = oauth.generateRandomState();
	let params: URLSearchParams;
	try {
		const query = new URLSearchParams({
			client_id,
			redirect_uri,
			response_type: 'code',
			scope,
			resource,
			prompt: 'consent',
			state,
			code_challenge_method: 'S256',
			code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
		});
		const url = await callback.receive(
			base + 'authorize?' + query.toString(),
			signal,
		);
		if (!url) return null;
		if (
			url.origin + url.pathname !== redirect_uri ||
			url.hash ||
			url.username ||
			url.password ||
			new Set(url.searchParams.keys()).size !== url.searchParams.size
		)
			throw Error('Invalid callback');
		try {
			params = oauth.validateAuthResponse(as, client, url, state);
		} catch (error) {
			if (
				error instanceof oauth.AuthorizationResponseError &&
				error.error === 'access_denied'
			)
				return null;
			throw error;
		}
	} finally {
		callback.close();
	}
	const expires = Date.now() + 3600000;
	const response = await oauth.authorizationCodeGrantRequest(
		as,
		client,
		oauth.None(),
		params,
		redirect_uri,
		verifier,
		{
			additionalParameters: { resource },
			signal,
			[oauth.allowInsecureRequests]: issuer.startsWith('http:'), // issuerOrigin allows loopback only
			[oauth.customFetch]: (url, init) =>
				fetch(url, {
					...init,
					credentials: 'omit',
					redirect: 'error',
					cache: 'no-store',
				}),
		},
	);
	const result = await oauth.processAuthorizationCodeResponse(
		as,
		client,
		response,
	);
	if (
		result.token_type !== 'bearer' ||
		(result.scope !== undefined && result.scope !== scope) ||
		result.expires_in !== 3600 ||
		result.refresh_token !== undefined ||
		!result.access_token.startsWith('ec_at_') ||
		result.access_token.includes('.')
	)
		throw Error('Invalid access');
	const token = result.access_token;
	const me = await fetch(resource + '/me', {
		signal,
		credentials: 'omit',
		redirect: 'error',
		cache: 'no-store',
		headers: { authorization: 'Bearer ' + token },
	});
	if (!me.ok) throw Error('Could not confirm destination');

	const { id, modelId, space, spaceId, scopes, intelligence } =
		(await me.json()) as {
			id?: unknown;
			modelId?: unknown;
			space?: unknown;
			spaceId?: unknown;
			scopes?: unknown;
			intelligence?: {
				id?: unknown;
				provider?: unknown;
				dailyLimit?: unknown;
				audio?: unknown;
			};
		};
	if (
		typeof id !== 'string' ||
		!/^app-[0-9a-f]{32}$/.test(id) ||
		!Array.isArray(scopes) ||
		scopes.length !== scope.split(' ').length ||
		scopes.some((value, i) => value !== scope.split(' ')[i])
	)
		throw Error('Unexpected authorization');
	const grant: Grant = { id, token, expires, data: scope !== 'intelligence' };
	if (grant.data) {
		if (
			typeof space !== 'string' ||
			!space.trim() ||
			typeof spaceId !== 'string' ||
			!spaceId
		)
			throw Error('Invalid destination');
		grant.spaceId = spaceId;
		grant.name = space;
	} else if (spaceId != null || space != null)
		throw Error('Unexpected destination');
	if (scope === 'data') {
		if (intelligence != null || modelId != null)
			throw Error('Unexpected model');
		return grant;
	}
	const identity = scope === 'intelligence' ? id : modelId;
	if (
		typeof identity !== 'string' ||
		!/^app-[0-9a-f]{32}$/.test(identity) ||
		typeof intelligence?.id !== 'string' ||
		!intelligence.id ||
		typeof intelligence.provider !== 'string' ||
		typeof intelligence.dailyLimit !== 'number' ||
		!Number.isFinite(intelligence.dailyLimit) ||
		intelligence.audio !== false
	)
		throw Error('Invalid model offer');
	grant.modelId = identity;
	grant.intelligence = {
		id: intelligence.id,
		provider: intelligence.provider,
		dailyLimit: intelligence.dailyLimit,
		audio: false,
	};
	return grant;
}

type Library = ReturnType<typeof handles> & {
	readonly name: string;
	readonly spaceId: string;
	readonly server: string;
};
export type Space = Connected<Library>;
export type Model = Connected<Service>;

/** A platform supplies only the interactive redirect. Credentials remain in this closure. */
export function oauthClient<T extends Registration>(begin: Begin<T>) {
	function cloud(registration: T) {
		const options = { ...registration };
		const origin = issuerOrigin(
			Object.hasOwn(options, 'server') ? options.server! : hosted,
		);
		const clientId = options.clientId;
		async function open(
			scope: Access,
			signal = new AbortController().signal,
		): Approval<Grant> {
			if (
				!origin ||
				typeof clientId !== 'string' ||
				!clientId.trim() ||
				clientId.trim() !== clientId
			)
				return accessErrors.InvalidIssuer();
			try {
				const callback = begin(options, origin);
				if (!callback) return accessErrors.PopupBlocked();
				const grant = await authorize(
					origin,
					clientId,
					scope,
					callback,
					signal,
				);
				return grant ? Ok(grant) : accessErrors.ApprovalCancelled();
			} catch {
				return signal.aborted
					? accessErrors.Disconnected()
					: accessErrors.AccessDenied();
			}
		}
		// Each capability can expire, disconnect and reconnect independently. A
		// subsequent reconnect requests only the permission represented by its handle.
		function space(g: Grant): Space {
			const server = origin!;
			const first: Grant = {
				id: g.id,
				spaceId: g.spaceId,
				name: g.name,
				data: true,
				token: g.token,
				expires: g.expires,
			};
			return connection<Library>(
				server,
				first,
				(send, signal) => ({
					...handles(send, signal, Object.freeze({ server, id: g.id })),
					server,
					spaceId: g.spaceId!,
					name: g.name!,
				}),
				(signal) => open('data', signal),
			);
		}
		function intelligence(g: Grant): Model {
			const first: Grant = {
				id: g.modelId!,
				data: false,
				intelligence: g.intelligence,
				token: g.token,
				expires: g.expires,
			};
			return connection<Service>(
				origin!,
				first,
				(send) => model(send, g.intelligence!),
				(signal) => open('intelligence', signal),
			);
		}
		return {
			/** Approve one space and model usage together in one user interaction. */
			async connect(): Approval<{ space: Space; model: Model }> {
				const result = await open('data intelligence');
				return result.error
					? result
					: Ok({ space: space(result.data), model: intelligence(result.data) });
			},
			async space(): Approval<Space> {
				const result = await open('data');
				return result.error ? result : Ok(space(result.data));
			},
			async model(): Approval<Model> {
				const result = await open('intelligence');
				return result.error ? result : Ok(intelligence(result.data));
			},
		};
	}

	/** Call directly from a user gesture. Omit permissions you don't need. */
	function connect(options: T & { space: true; model: true }): Approval<{
		space: Space;
		model: Model;
	}>;
	function connect(
		options: T & { space: true; model?: never },
	): Approval<{ space: Space }>;
	function connect(
		options: T & { model: true; space?: never },
	): Approval<{ model: Model }>;
	async function connect(
		options: T & { space?: true; model?: true },
	): Approval<{ space: Space } | { model: Model }> {
		const request = { ...options };
		const space = Object.hasOwn(request, 'space');
		const model = Object.hasOwn(request, 'model');
		if (
			(space && request.space !== true) ||
			(model && request.model !== true) ||
			(!space && !model)
		)
			return accessErrors.InvalidIssuer();

		const client = cloud(request);
		if (space && model) return client.connect();
		if (space) {
			const { data, error } = await client.space();
			return error ? Err(error) : Ok({ space: data });
		}
		const { data, error } = await client.model();
		return error ? Err(error) : Ok({ model: data });
	}

	return Object.assign(cloud, { connect });
}
type Send = (op: string, init: RequestInit) => Promise<Response>;

// Each handle owns its credential and renews only its original permission.
function connection<T>(
	origin: string,
	first: Grant,
	open: (send: Send, signal: AbortSignal) => T,
	renew: (signal: AbortSignal) => Approval<Grant>,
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
		pending = renew(signal)
			.then((next): Awaited<Approval<Connected<T>>> => {
				if (next.error) return next;
				if (signal.aborted) return accessErrors.Disconnected();
				if (next.data.id !== id || next.data.spaceId !== first.spaceId)
					return accessErrors.AccountMismatch();
				const info = next.data.intelligence;
				if (
					info?.id !== offer?.id ||
					info?.provider !== offer?.provider ||
					info?.audio !== offer?.audio
				)
					return accessErrors.OfferChanged();
				// The allowance can change without changing the approved provider.
				if (info) Object.assign(connection, { dailyLimit: info.dailyLimit });
				if (next.data.name) Object.assign(connection, { name: next.data.name });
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

function model(send: Send, info: NonNullable<Grant['intelligence']>): Service {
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
