import { Ok } from 'wellcrafted/result';
import { ActionError, type Answer } from '../answer.js';
import { isPlainObject } from '../json.js';
import { isName } from '../name.js';
import { writeErr } from './output.js';

export const hosted = {
	origin: 'https://epicenter-records-pilot.epicenter.workers.dev',
	secrets: Bun.secrets as Pick<typeof Bun.secrets, 'get' | 'set' | 'delete'>,
};
type Host = typeof hosted;
const client = 'epicenter-cli';
const grantType = 'urn:ietf:params:oauth:grant-type:device_code';
const refuse = (message: string) => ActionError.NotStarted({ message });

async function exchange(
	origin: string,
	path: string,
	fields: Record<string, string>,
) {
	return fetch(`${origin}/api/auth/${path}`, {
		method: 'POST',
		body: new URLSearchParams({ client_id: client, ...fields }),
		redirect: 'error',
		signal: AbortSignal.timeout(15000),
	});
}

async function revoke(origin: string, token: string) {
	const response = await exchange(origin, 'oauth2/revoke', { token });
	return response.ok;
}

/** No refresh token. Every grant is bound to one account and app for its lifetime. */
async function login(
	host: Host,
	key: { service: string; name: string },
	args: string[],
): Promise<Answer> {
	if (!args.length || args[0] === '--access')
		args = ['--app', 'notes', ...args];
	const [flag, app, accessFlag, access = 'read'] = args;
	if (
		flag !== '--app' ||
		!isName(app) ||
		!(args.length === 2 || (args.length === 4 && accessFlag === '--access')) ||
		!['read', 'edit'].includes(access)
	)
		return refuse(
			'Usage: epicenter login --profile <name> --app <app> [--access read|edit]',
		);
	const { origin, secrets } = host;
	const existing = await secrets.get(key);
	const previous = existing ? JSON.parse(existing) : undefined;
	if (previous?.expires > Date.now() / 1000)
		return refuse(
			'Profile already in use. Log out of this profile or choose a new name.',
		);
	const scope = `${app}:${access}`;
	const start = await exchange(origin, 'device/code', { scope });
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
		`Open ${origin}/device and enter ${info.user_code} to approve ${scope} for profile ${key.name}.`,
	);
	const deadline = Date.now() + Math.min(300, info.expires_in) * 1000;
	let interval = info.interval * 1000;
	while (Date.now() + interval < deadline) {
		await Bun.sleep(interval);
		const reply = await exchange(origin, 'oauth2/token', {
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
		if (
			!reply.ok ||
			typeof data.access_token !== 'string' ||
			data.scope !== scope ||
			typeof data.expires_in !== 'number' ||
			typeof data.token_type !== 'string' ||
			data.token_type.toLowerCase() !== 'bearer' ||
			!(data.expires_in > 0)
		)
			return refuse(
				data.error === 'access_denied'
					? 'Access declined.'
					: 'Login did not complete.',
			);
		const token = data.access_token;
		try {
			// A profile is a destination. Reauthorizing it must never silently
			// send an existing script's edits to a different account.
			const discovery = await fetch(`${origin}/actions/`, {
				headers: { authorization: `Bearer ${token}` },
				redirect: 'error',
				signal: AbortSignal.timeout(15000),
			});
			const listing = await discovery.json();
			if (
				!discovery.ok ||
				!isPlainObject(listing) ||
				typeof listing.account !== 'string' ||
				!/^[0-9a-f]{32}$/.test(listing.account) ||
				typeof listing.expires !== 'number' ||
				!Array.isArray(listing.apps) ||
				listing.apps.length !== 1 ||
				listing.apps[0]?.name !== app
			)
				throw Error();
			const { account, expires } = listing;
			if (existing && previous?.account !== account) {
				await revoke(origin, token).catch(() => false);
				return refuse(
					'This profile belongs to another account. Log out of it first or choose another profile name.',
				);
			}
			if ((await secrets.get(key)) !== existing) throw Error();
			await secrets.set({
				...key,
				value: JSON.stringify({ account, token, expires }),
			});
			return Ok({
				profile: key.name,
				account,
				app,
				access,
				expiresAt: new Date(expires * 1000).toISOString(),
			});
		} catch {
			await revoke(origin, token).catch(() => false);
			return refuse(
				'Could not save this profile. Check the system credential store and whether another login finished.',
			);
		}
	}
	return refuse('The sign-in code expired. Start login again.');
}

export async function profileCommand(
	argv: string[],
	host: Host,
	run: (
		words: string[],
		profile: { url: string; name: string; token: string },
	) => Promise<Answer>,
): Promise<Answer> {
	const management = argv[0] !== '--profile';
	const [name, ...args] = argv.slice(management ? 2 : 1);
	if (
		!isName(name) ||
		name.length > 64 ||
		args.some((word) => ['--port', '--url', '--profile'].includes(word))
	)
		return refuse('Choose one --profile <name> without --port or --url.');
	if (management && argv[0] === 'logout' && args.length)
		return refuse('Usage: epicenter logout --profile <name>');
	if (!management && (args[0] === 'serve' || args[0] === 'build'))
		return refuse('Serve and build require a local home.');
	const key = { service: `epicenter-cli:${host.origin}`, name };
	if (management && argv[0] === 'login') return login(host, key, args);
	const saved = await host.secrets.get(key);
	if (!saved) return refuse(`No saved login for profile ${name}.`);
	const { token, expires } = JSON.parse(saved);
	if (typeof token !== 'string' || !Number.isFinite(expires))
		return refuse('Invalid saved profile.');
	if (management) {
		const revoked =
			expires <= Date.now() / 1000 ||
			(await revoke(host.origin, token).catch(() => false));
		if ((await host.secrets.get(key)) === saved) await host.secrets.delete(key);
		if (!revoked)
			return ActionError.Unreachable({
				message:
					'Removed local login. Server revocation unconfirmed. The grant may remain valid until expiry.',
			});
		return Ok({ profile: name, revoked: true });
	}
	if (expires <= Date.now() / 1000)
		return refuse('Profile expired. Sign in again.');
	return run(args, { url: host.origin, name, token });
}
