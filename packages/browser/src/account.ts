import { Err, Ok } from 'wellcrafted/result';

import {
	type JsonModel,
	modelMethods,
	type Reply,
	type TextModel,
} from './model.js';

const cloud = 'https://auth.epicenter.so';
type Access = 'data' | 'intelligence';

type Open<T> = (
	path: string,
	send: (url: string, init: RequestInit) => Promise<Response>,
) => T;

// Name the recursive return type so emitted declarations keep it after renewal.
export type Library<T> = T & {
	readonly id: string;
	readonly accountURL: string;
	readonly expires: number;
	intelligence(): Promise<ApprovedModel>;
	reconnect(): Promise<Library<T>>;
};

export type ApprovedModel = Intelligence & {
	readonly id: string;
	reconnect(): Promise<ApprovedModel>;
};

type Grant = {
	id: string;
	token: string;
	expires: number;
	data: boolean;
	intelligence?: { provider: string; dailyLimit: number; audio: boolean };
};
export type Intelligence = TextModel &
	JsonModel & {
		dailyLimit: number;
		transcribe?: (audio: ArrayBuffer, language?: string) => Reply<string>;
	};

// Call from a user gesture. The opener and the consent page each verify
// the other window. A credential never travels in a URL or browser storage.
function approve(origin: string, access: Access) {
	if (access !== 'data' && access !== 'intelligence')
		throw Error('Invalid access request.');
	return new Promise<Grant>((resolve, reject) => {
		const popup = window.open(
			origin + '/connect',
			'_blank',
			'popup,width=480,height=680',
		);
		if (!popup) return reject(Error('Allow the sign-in window to connect.'));
		const finish = () => {
			clearInterval(timer);
			window.removeEventListener('message', receive);
		};
		const timer = setInterval(() => {
			if (popup.closed) {
				finish();
				reject(Error('No new access granted.'));
			}
		}, 500);
		function receive(event: MessageEvent) {
			if (event.source !== popup || event.origin !== origin) return;
			if (event.data === 'epicenter:ready')
				return popup?.postMessage(
					{ type: 'epicenter:connect', access },
					origin,
				);
			if (event.data?.type !== 'epicenter:connected') return;
			finish();
			const { data, intelligence, token, expires } = event.data;
			if (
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
				return reject(Error('Epicenter did not approve the requested access.'));
			}
			resolve(event.data);
		}
		window.addEventListener('message', receive);
	});
}

export async function connectWith<T>(handles: Open<T>, issuer = cloud) {
	if (typeof issuer !== 'string') throw Error('Invalid access request.');
	const { origin } = new URL(issuer);
	const grant = await approve(origin, 'data');
	return space(handles, origin, grant.id, grant).library;
}

/** Approve model use without requesting any access to the site’s data. */
export async function intelligence(issuer = cloud) {
	const { origin } = new URL(issuer);
	const grant = await approve(origin, 'intelligence');
	return space(() => ({}), origin, grant.id).approvedModel(grant);
}

// Reopen saved documents on a plane. The ID alone grants no server access.
export function resumeWith<T>(handles: Open<T>, id: string, issuer = cloud) {
	return space(handles, new URL(issuer).origin, id).library;
}

function space<T>(
	handles: Open<T>,
	origin: string,
	id: string,
	initial?: Grant,
) {
	if (!/^app-[a-f0-9]{32}$/.test(id)) throw Error('Invalid app space.');
	const path = origin + '/spaces/' + id + '/';
	async function send(
		op: string,
		init: RequestInit,
		current: Grant | undefined,
	) {
		if (!current || current.expires <= Date.now())
			return new Response(null, { status: 403 });
		return fetch(origin + '/v1/' + op, {
			...init,
			credentials: 'omit',
			redirect: 'error',
			headers: { ...init.headers, authorization: 'Bearer ' + current.token },
		});
	}
	let dataGrant = initial;
	let modelGrant: Grant | undefined;
	const client = handles(path, async (url, init) => {
		const current = dataGrant;
		const response = await send(url.slice(path.length), init, current);
		if (response.status === 403 && dataGrant === current) dataGrant = undefined;
		return response;
	});
	function model(
		current: Grant,
		info: NonNullable<Grant['intelligence']>,
	): Intelligence {
		// Bind this model to exactly the approval the user saw. A cached model
		// must never redirect a prompt to a different provider after reconnect.
		async function request(op: string, init: RequestInit): Reply<string> {
			try {
				const response = await send(
					op,
					{ method: 'POST', ...init },
					current === modelGrant ? current : undefined,
				);
				if (response.status === 403) {
					if (current === modelGrant) modelGrant = undefined;
					return Err({ reason: 'needs renewed approval' });
				}
				if (response.status === 429)
					return Err({ reason: 'reached the daily limit' });
				if (response.status === 422)
					return Err({ reason: 'could not detect speech' });
				if (response.status === 413)
					return Err({ reason: 'received too much input' });
				if (!response.ok)
					return Err({ reason: 'could not complete the request' });
				const result = await response.json();
				return typeof result?.text === 'string'
					? Ok(result.text)
					: Err({ reason: 'returned an incomplete reply' });
			} catch {
				return Err({ reason: 'did not finish. The attempt may have counted' });
			}
		}
		return {
			provider: info.provider,
			dailyLimit: info.dailyLimit,
			...modelMethods(
				async ({ instructions, messages, schema, signal, onDelta }) => {
					const answer = await request('complete', {
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify({
							instructions: schema
								? instructions +
									'\nReturn JSON matching ' +
									JSON.stringify(schema)
								: instructions,
							messages,
							json: !!schema,
						}),
						signal: AbortSignal.any([signal, AbortSignal.timeout(65000)]),
					});
					if (!answer.error) onDelta?.(answer.data);
					return answer;
				},
			),
			transcribe: info.audio
				? (audio, language) =>
						request('transcribe', {
							headers: {
								'content-type': 'application/octet-stream',
								...(language ? { 'x-speech-language': language } : {}),
							},
							body: audio,
							signal: AbortSignal.timeout(65000),
						})
				: undefined,
		};
	}

	function sameAccount(grant: Grant) {
		if (grant.id !== id)
			throw Error(
				'This copy belongs to another account. Reconnect with the original account or switch libraries in Settings.',
			);
		return grant;
	}

	function approvedModel(grant: Grant): ApprovedModel {
		sameAccount(grant);
		if (!grant.intelligence) throw Error('Expected intelligence approval.');
		modelGrant = grant;
		return { ...model(grant, grant.intelligence), id, reconnect: requestModel };
	}

	async function requestModel() {
		return approvedModel(await approve(origin, 'intelligence'));
	}

	const library: Library<T> = {
		...client,
		id,
		accountURL: origin + '/#' + id,
		get expires() {
			return dataGrant?.expires ?? 0;
		},
		intelligence: requestModel,
		async reconnect() {
			dataGrant = sameAccount(await approve(origin, 'data'));
			return library;
		},
	};
	return { library, approvedModel };
}
