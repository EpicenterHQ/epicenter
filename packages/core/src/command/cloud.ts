import { Err, Ok } from 'wellcrafted/result';

import { ActionError, type Answer } from '../answer.js';
import { cloudRequest } from '../cloud-http.js';
import { isPlainObject, parseJson } from '../json.js';
import { isName } from '../name.js';
import { writeErr } from './output.js';
import { ownerCommand, ownerReads, siteReads } from './owner.js';

// Keep Bun's ambient types out of the public Cloud declarations.
type Key = { service: string; name: string };
type Host = {
	origin: string;
	secrets: {
		get(key: Key): Promise<string | null>;
		set(entry: Key & { value: string }): Promise<void>;
		delete(key: Key): Promise<boolean>;
	};
};
export const hosted: Host = {
	origin: 'https://auth.epicenter.so',
	secrets: Bun.secrets,
};
const client = 'cli';
const grantType = 'urn:ietf:params:oauth:grant-type:device_code';
const refuse = (message: string) => ActionError.NotStarted({ message });

const needsConnection = () =>
	Err({
		name: 'NeedsConnection' as const,
		message: 'Sign in again for this destination.',
	});
const denied = () =>
	Err({
		name: 'AccessDenied' as const,
		message: 'This grant does not allow that operation.',
	});

function grantFailure(status: number) {
	if (status === 401) return needsConnection();
	if (status === 403) return denied();
}

async function exchange(
	origin: string,
	path: string,
	fields: Record<string, string>,
) {
	return fetch(`${origin}/oauth/${path}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ client_id: client, ...fields }),
		redirect: 'error',
		signal: AbortSignal.timeout(15000),
	});
}

async function revoke(origin: string, token: string) {
	const response = await exchange(origin, 'revoke', { token });
	return response.ok;
}

export type Destination = { account: string; origin: string };
const ownerScope = 'owner:read';
const accountId = (value: unknown): value is string =>
	typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const grantKey = (issuer: string, { account, origin }: Destination) => ({
	service: `epicenter-cli:${issuer}:${account}`,
	name: origin,
});

async function readGrant(
	host: Host,
	destination: Destination | { account: string; owner: true },
) {
	const { account } = destination;
	const owner = 'owner' in destination;
	if (!accountId(account)) return refuse('Specify a full account ID.');
	if (!owner && !isAppOrigin(destination.origin))
		return refuse('Specify an exact app origin.');
	const key = grantKey(host.origin, {
		account,
		origin: owner ? ownerScope : destination.origin,
	});
	const saved = await host.secrets.get(key);
	if (!saved) return needsConnection();
	const grant = parseJson(saved);
	if (
		!isPlainObject(grant) ||
		(owner && (grant.account !== account || grant.scope !== ownerScope)) ||
		typeof grant.token !== 'string' ||
		!grant.token ||
		typeof grant.expires !== 'number' ||
		!Number.isFinite(grant.expires)
	)
		return refuse('Invalid saved credential.');
	return Ok({ key, saved, token: grant.token, expires: grant.expires });
}

function isAppOrigin(value: string) {
	if (typeof value !== 'string' || value.length > 300) return false;
	const url = URL.parse(value);
	return (
		!!url &&
		url.origin === value &&
		!url.hostname.endsWith('.') &&
		(url.protocol === 'https:' ||
			(url.protocol === 'http:' &&
				['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
	);
}

async function discover(origin: string, token: string, app: string) {
	const reply = await fetch(origin + '/v1/grant', {
		headers: { authorization: `Bearer ${token}` },
		redirect: 'error',
		signal: AbortSignal.timeout(15000),
	}).catch(() => null);
	if (reply?.status !== 200) {
		if (reply) {
			void reply.body?.cancel().catch(() => undefined);
			const error = grantFailure(reply.status);
			if (error) return error;
			if (reply.status >= 400 && reply.status < 500)
				return refuse('The server did not confirm the requested grant.');
		}
		return ActionError.Unreachable({
			message: 'Could not verify the Cloud login.',
		});
	}
	const listing: unknown = await reply.json().catch(() => null);
	if (
		!isPlainObject(listing) ||
		typeof listing.account !== 'string' ||
		!/^[0-9a-f]{32}$/.test(listing.account) ||
		typeof listing.expires !== 'number' ||
		!(listing.expires > Date.now() / 1000) ||
		(listing.access !== 'read' && listing.access !== 'edit') ||
		listing.origin !== app ||
		typeof listing.app !== 'string' ||
		!/^app-[a-f0-9]{32}$/.test(listing.app)
	)
		return refuse('The server did not confirm the requested app and grant.');
	const names = ['collections', 'documents', 'document', 'pull', 'list', 'get'];
	if (listing.access === 'edit') names.push('sync', 'write');
	return Ok({
		app: listing.app,
		account: listing.account,
		expires: listing.expires,
		access: listing.access as 'read' | 'edit',
		actions: names.map((name) => ({ name })),
	});
}

export async function openHostedOwner(host: Host, account: string) {
	const result = await readGrant(host, { account, owner: true }).catch(() =>
		refuse('Could not read the system credential store.'),
	);
	if (result.error) return Err(result.error);
	const { token, expires } = result.data;
	if (expires <= Date.now() / 1000) return needsConnection();
	return Ok(ownerReads(host.origin, token, expires));
}

// Unlike a site grant, opening the owner handle only checks the local login.
async function verifyOwner(host: Host, account: string) {
	const owner = await openHostedOwner(host, account);
	return owner.error ? owner : owner.data.apps();
}

export async function openHostedGrant(
	host: Host,
	{ account, origin: app }: Destination,
) {
	const { data: grant, error: grantError } = await readGrant(host, {
		account,
		origin: app,
	}).catch(() => refuse('Could not read the system credential store.'));
	if (grantError !== null) return Err(grantError);
	const { token, expires } = grant;
	if (expires <= Date.now() / 1000) return needsConnection();
	const { origin } = host;
	const { data: verified, error: verifyError } = await discover(
		origin,
		token,
		app,
	);
	if (verifyError !== null) return Err(verifyError);
	if (verified.account !== account)
		return refuse('The server reported another account.');

	// Capture the verified grant once. A later login can never redirect an in-flight script.
	const { expires: deadline, actions, access } = verified;
	const allowed = new Set(actions.map((a) => a.name));
	async function send(
		plan: NonNullable<ReturnType<typeof cloudRequest>>,
		signal?: AbortSignal,
	) {
		if (deadline <= Date.now() / 1000)
			return new Response(null, { status: 401 });
		const timeout = AbortSignal.timeout(30000);
		return fetch(origin + '/v1/' + plan.path, {
			...plan.init,
			headers: { ...plan.init.headers, authorization: 'Bearer ' + token },
			signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
		});
	}
	// Keep status and error bodies intact for the shared SDK decoder. Never
	// accept a URL or arbitrary fetch options from a credential holder.
	async function requestRecords(
		action: string,
		input: Record<string, unknown>,
		signal?: AbortSignal,
	) {
		if (!['list', 'get', 'write'].includes(action) || !allowed.has(action))
			return new Response(null, { status: 403 });
		const plan = cloudRequest(action, input);
		if (!plan) return new Response(null, { status: 400 });
		return send(plan, signal);
	}
	async function call(
		action: string,
		input: Record<string, unknown> = {},
	): Promise<Answer> {
		if (access === 'read' && (action === 'write' || action === 'sync'))
			return denied();
		if (!allowed.has(action))
			return refuse('This action is unavailable on this grant.');

		let plan;
		try {
			plan = cloudRequest(action, input);
		} catch {
			return refuse('Expected JSON input.');
		}
		if (!plan) return refuse('Invalid collection, key or operation input.');
		try {
			const response = await send(plan);
			const failure = grantFailure(response.status);
			if (failure) return failure;
			if (response.status === 204) return Ok({ ok: true });
			const result = await response.json();
			if (!isPlainObject(result)) throw Error('Invalid reply');
			const error = isPlainObject(result.error) ? result.error : {};
			if (response.ok)
				return Ok(action === 'collections' ? result.collections : result);
			if (response.status === 409 && error.code === 'conflict')
				return Err({
					name: 'Conflict',
					message: 'Check the saved value.',
					current: error.current,
				});
			return Err({
				name: response.status === 413 ? 'DocumentTooLarge' : 'Refused',
				status: response.status,
				message:
					typeof error.message === 'string'
						? error.message
						: 'Cloud refused the request.',
			});
		} catch {
			return ActionError.Unreachable({
				message: 'Cloud did not confirm the result.',
			});
		}
	}
	// Only the Bun SDK uses this grant operation. Keep the command list and
	// the record transport scoped to their existing actions.
	async function requestDocumentRemoval(name: string, signal: AbortSignal) {
		if (access !== 'edit') return new Response(null, { status: 403 });
		const plan = cloudRequest('remove-document', { collection: name });
		if (!plan) return new Response(null, { status: 400 });
		return send(plan, signal);
	}
	return Ok({
		...verified,
		...siteReads((path) =>
			send({ path, init: { method: 'GET', redirect: 'error' } }),
		),
		call,
		requestRecords,
		requestDocumentRemoval,
	});
}

/** No refresh token. Owner access requires its own explicit approval and keychain entry. */
async function login(host: Host, args: string[]): Promise<Answer> {
	const [flag, app, accessFlag, access = 'read'] = args;
	const owner = flag === '--owner' && args.length === 1;
	if (
		!owner &&
		(flag !== '--origin' ||
			!app ||
			!isAppOrigin(app) ||
			!(
				args.length === 2 ||
				(args.length === 4 && accessFlag === '--access')
			) ||
			!['read', 'edit'].includes(access))
	)
		return refuse(
			'Usage: epicenter login --owner or epicenter login --origin <origin> [--access read|edit]',
		);
	const { origin, secrets } = host;
	const scope = owner
		? ownerScope
		: (access === 'read' ? 'data:read:' : 'data:') + app;
	const start = await exchange(origin, 'device_authorization', { scope });
	if (!start.ok)
		return refuse(
			'Login could not start. Check the app name and try again later.',
		);
	const info = await start.json();
	if (
		!isPlainObject(info) ||
		typeof info.user_code !== 'string' ||
		typeof info.device_code !== 'string' ||
		typeof info.expires_in !== 'number' ||
		typeof info.interval !== 'number' ||
		!/^[a-zA-Z0-9-]{6,16}$/.test(info.user_code) ||
		!info.device_code ||
		info.verification_uri !== `${origin}/device` ||
		!(info.expires_in > 0) ||
		!(info.interval > 0)
	)
		return refuse('Invalid device request.');
	writeErr(
		`Open ${origin}/device and enter ${info.user_code} to approve ${scope}.`,
	);
	const deadline = Date.now() + Math.min(300, info.expires_in) * 1000;
	let interval = info.interval * 1000;
	while (Date.now() + interval < deadline) {
		await Bun.sleep(interval);
		const reply = await exchange(origin, 'token', {
			grant_type: grantType,
			device_code: info.device_code,
		});
		const data = await reply.json();
		if (!isPlainObject(data)) return refuse('Invalid token response.');
		if (data.error === 'authorization_pending') continue;
		if (data.error === 'slow_down') {
			interval += 5000;
			continue;
		}
		const grant =
			Array.isArray(data.grants) && data.grants.length === 1
				? data.grants[0]
				: null;
		if (
			!reply.ok ||
			!isPlainObject(grant) ||
			typeof grant.access_token !== 'string' ||
			!grant.access_token ||
			grant.capability !==
				(owner ? ownerScope : access === 'read' ? 'data:read' : 'data') ||
			typeof grant.expires_in !== 'number' ||
			typeof grant.token_type !== 'string' ||
			grant.token_type.toLowerCase() !== 'bearer' ||
			!(grant.expires_in > 0)
		)
			return refuse(
				data.error === 'access_denied'
					? 'Access declined.'
					: 'Login did not complete.',
			);
		const token = grant.access_token;
		try {
			let account: string, expires: number;
			if (owner) {
				if (
					!accountId(data.account_id) ||
					data.app !== null ||
					!Number.isSafeInteger(grant.expires_in) ||
					grant.expires_in > 3600
				)
					throw Error();
				account = data.account_id;
				expires = Math.floor(Date.now() / 1000) + grant.expires_in;
			} else {
				const verified = await discover(origin, token, app!);
				if (verified.error || verified.data.access !== access) throw Error();
				({ account, expires } = verified.data);
			}
			const key = grantKey(origin, {
				account,
				origin: owner ? ownerScope : app!,
			});
			const existing = await secrets.get(key);
			if (existing && JSON.parse(existing).expires > Date.now() / 1000) {
				// A remotely revoked login can outlive its server grant locally.
				// Only replace it on a definitive rejection, never on a network error.
				const previous = owner
					? await verifyOwner(host, account)
					: await openHostedGrant(host, { account, origin: app! });
				if (previous.error?.name !== 'NeedsConnection') {
					await revoke(origin, token).catch(() => false);
					if (previous.error?.name === 'AccessDenied') {
						const target = owner
							? '--owner'
							: `--origin '${app!.replaceAll("'", "'\\''")}'`;
						return Err({
							...previous.error,
							message: `Cloud denied access with the saved login. Review the destination before approving again. To remove the saved login, run\nepicenter logout --account ${account} ${target}`,
						});
					}
					if (previous.error) return Err(previous.error);
					return refuse(
						'Already signed in for this destination. Log out before replacing access.',
					);
				}
			}
			if ((await secrets.get(key)) !== existing) throw Error();
			await secrets.set({
				...key,
				value: JSON.stringify(
					owner ? { account, scope, token, expires } : { token, expires },
				),
			});
			return Ok({
				account,
				...(owner ? { access: ownerScope } : { origin: app, access }),
				expiresAt: new Date(expires * 1000).toISOString(),
			});
		} catch {
			await revoke(origin, token).catch(() => false);
			return refuse(
				'Could not save this login. Check the system credential store and whether another login finished.',
			);
		}
	}
	return refuse('The sign-in code expired. Start login again.');
}

export async function cloudCommand(
	argv: string[],
	host: Host,
): Promise<Answer> {
	if (argv[0] === 'login') return login(host, argv.slice(1));
	const logout = argv[0] === 'logout';
	const [accountFlag, account, originFlag, ...args] = argv.slice(
		logout ? 1 : 0,
	);
	const owner = originFlag === '--owner';
	const origin = owner ? ownerScope : args.shift();
	if (
		accountFlag !== '--account' ||
		!account ||
		(!owner && originFlag !== '--origin') ||
		!origin ||
		args.length > (logout ? 0 : owner ? 4 : 2) ||
		(args[0] !== undefined &&
			(!isName(args[0]) || ['serve', 'build'].includes(args[0])))
	)
		return refuse(
			'Specify --account <id> followed by --owner or --origin <origin>.',
		);
	const destination = { account, origin };
	if (logout) {
		const { data: grant, error } = await readGrant(
			host,
			owner ? { account, owner: true } : destination,
		);
		if (error) return Err(error);
		const { key, saved, token, expires } = grant;
		const revoked =
			expires <= Date.now() / 1000 ||
			(await revoke(host.origin, token).catch(() => false));
		if ((await host.secrets.get(key)) === saved) await host.secrets.delete(key);
		if (!revoked)
			return ActionError.Unreachable({
				message:
					'Removed local login. Server revocation unconfirmed. The grant may remain valid until expiry.',
			});
		return Ok(
			owner
				? { account, access: ownerScope, revoked: true }
				: { ...destination, revoked: true },
		);
	}
	if (owner) {
		const opened = await openHostedOwner(host, account);
		if (opened.error) return Err(opened.error);
		return ownerCommand(opened.data, args);
	}
	const [action, input = '{}'] = args;
	const values = parseJson(input);
	if (!isPlainObject(values)) return refuse('Expected a JSON object.');
	const { data: grant, error } = await openHostedGrant(host, destination);
	if (error) return Err(error);
	if (!action)
		return Ok({
			...destination,
			access: grant.access,
			expires: grant.expires,
			actions: grant.actions,
		});
	return grant.call(action, values);
}
