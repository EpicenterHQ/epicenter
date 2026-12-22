#!/usr/bin/env bun
/**
 * Read-only audit of our Cloudflare zones: HTTPS, TLS, DNSSEC, and SPF/DMARC.
 * Never writes. Run when adding a domain or changing domain settings:
 *
 *   bun run audit:cloudflare:remote   (production; Infisical supplies CLOUDFLARE_ZONE_TOKEN)
 *
 * New zone? Add it to ZONES with a mail policy: 'none' (must be spoof-proof),
 * 'external' (provider-managed mail, leave alone), or 'review' (undecided).
 *
 * Before acting on a result: a cached DNS response can outlive a change, so
 * compare an unexpected one with the authoritative nameservers before editing
 * records. Confirm the intended mail provider before touching SPF.
 */

const ZONES = [
	{ name: 'epicenter.so', mail: 'external' },
	{ name: 'epicenter.sh', mail: 'external' },
	{ name: 'epicenter.audio', mail: 'none' }, // keep while the registration is active
	{ name: 'epicenter.build', mail: 'none' },
	{ name: 'epicenter.chat', mail: 'none' },
	{ name: 'epicenter.email', mail: 'none' },
	{ name: 'epicenter.md', mail: 'external' },
	{ name: 'epicenter.social', mail: 'none' },
	{ name: 'epicenter.software', mail: 'review' },
	{ name: 'getepicenter.com', mail: 'external' },
	{ name: 'getwhispering.com', mail: 'none' },
	{ name: 'opensidian.com', mail: 'none' },
	{ name: 'whispering.studio', mail: 'none' },
] as const;

const WEB_BASELINE = {
	always_use_https: 'on',
	automatic_https_rewrites: 'on',
	ssl: 'strict',
} as const;

const token = process.env.CLOUDFLARE_ZONE_TOKEN;
if (!token)
	throw new Error(
		'CLOUDFLARE_ZONE_TOKEN is not set. Run `bun run audit:cloudflare:remote`.',
	);
if (process.argv.length > 2)
	throw new Error('This audit accepts no arguments.');

let issues = 0;
console.log(`Read-only audit of ${ZONES.length} declared zones`);

for (const zone of ZONES) {
	console.log(`\n${zone.name} (mail: ${zone.mail})`);
	try {
		const matches = await readCloudflare<Array<{ id: string }>>(
			`/zones?name=${encodeURIComponent(zone.name)}`,
		);
		const match = matches[0];
		if (matches.length !== 1 || !match) {
			throw new Error(`Expected one visible zone; found ${matches.length}`);
		}
		const zoneId = match.id;
		const settingIds = [...Object.keys(WEB_BASELINE), 'min_tls_version'];
		const [settings, dnssec, rootTxt, dmarcTxt, delegation] = await Promise.all(
			[
				Promise.all(
					settingIds.map(async (id) => {
						const setting = await readCloudflare<{ value: unknown }>(
							`/zones/${zoneId}/settings/${id}`,
						);
						return [id, setting.value] as const;
					}),
				),
				readCloudflare<{ status: string; ds: string | null }>(
					`/zones/${zoneId}/dnssec`,
				),
				readTxt(zone.name),
				readTxt(`_dmarc.${zone.name}`),
				lookup(zone.name, 'DS'),
			],
		);
		const values = Object.fromEntries(settings);
		for (const [id, expected] of Object.entries(WEB_BASELINE)) {
			check(
				values[id] === expected,
				`${id}: ${JSON.stringify(values[id])}; expected ${expected}`,
			);
		}
		const tls = Number(values.min_tls_version);
		check(
			Number.isFinite(tls) && tls >= 1.2,
			`minimum TLS: ${String(values.min_tls_version)}; expected at least 1.2`,
		);
		const ds = dnssec.ds?.split(/\s+DS\s+/i)[1]?.toLowerCase();
		const published =
			delegation.Answer?.filter((record) => record.type === 43) ?? [];
		if (!delegation.AD || !published.length) {
			const parent = zone.name.split('.').slice(1).join('.');
			const parentDS = await lookup(parent, 'DS');
			const reason = !parentDS.Answer?.some((record) => record.type === 43)
				? `no DS at .${parent} in the root`
				: !published.length
					? 'no public DS in the parent zone'
					: 'delegation could not be validated';
			check(false, `DNSSEC ${dnssec.status}: ${reason}`);
		} else {
			check(
				dnssec.status === 'active' &&
					published.some((record) => record.data.toLowerCase() === ds),
				`DNSSEC ${dnssec.status}: public DS must match Cloudflare`,
			);
		}

		const spf = rootTxt.filter((record) => /^v=spf1(?:\s|$)/i.test(record));
		const dmarc = dmarcTxt.filter((record) =>
			/^v=DMARC1(?:;|\s|$)/i.test(record),
		);
		console.log(`  public SPF: ${JSON.stringify(spf)}`);
		console.log(`  public DMARC: ${JSON.stringify(dmarc)}`);
		check(
			spf.length <= 1,
			`SPF record count: ${spf.length}; duplicates need review`,
		);
		check(
			dmarc.length <= 1,
			`DMARC record count: ${dmarc.length}; duplicates need review`,
		);
		if (zone.mail === 'external') {
			check(spf.length > 0, 'mail domain publishes SPF');
			check(dmarc.length > 0, 'mail domain publishes DMARC');
		}
		if (zone.mail === 'none') {
			check(
				spf.length === 1 && spf[0]?.toLowerCase() === 'v=spf1 -all',
				'no-mail SPF must be v=spf1 -all',
			);
			check(
				dmarc.length === 1 &&
					/(?:^|;)\s*p\s*=\s*reject\s*(?:;|$)/i.test(dmarc[0] ?? ''),
				'no-mail DMARC must specify p=reject',
			);
		}
	} catch (error) {
		issues++;
		console.error(
			`  error: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
}

console.log(`\n${issues} issue(s).`);
process.exitCode = issues > 0 ? 1 : 0;

function check(passed: boolean, message: string) {
	console.log(`  ${passed ? 'ok' : 'issue'} ${message}`);
	if (!passed) issues++;
}

async function readCloudflare<T>(path: string): Promise<T> {
	const response = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
		method: 'GET',
		headers: { Authorization: `Bearer ${token}` },
		signal: AbortSignal.timeout(20_000),
	});
	const body = (await response.json()) as {
		success: boolean;
		result: T;
		errors?: Array<{ code: number; message: string }>;
	};
	if (!response.ok || !body.success) {
		throw new Error(
			`Cloudflare GET ${path} failed (${response.status}): ${JSON.stringify(body.errors)}`,
		);
	}
	return body.result;
}

async function readTxt(name: string) {
	const result = await lookup(name, 'TXT');
	return (result.Answer ?? [])
		.filter((record) => record.type === 16)
		.map((record) => record.data.replace(/^"|"$/g, '').replace(/"\s+"/g, ''));
}

// Ask a validating resolver separately from Cloudflare's zone configuration.
// The DNSSEC status alone cannot say which level is missing a DS record.
async function lookup(name: string, type: 'DS' | 'TXT') {
	const url = new URL('https://cloudflare-dns.com/dns-query');
	url.searchParams.set('name', name);
	url.searchParams.set('type', type);
	const response = await fetch(url, {
		headers: { accept: 'application/dns-json' },
		signal: AbortSignal.timeout(10000),
	});
	if (!response.ok)
		throw new Error(`${type} lookup for ${name}: HTTP ${response.status}`);
	const result = (await response.json()) as {
		Status: number;
		AD: boolean;
		Answer?: Array<{ type: number; data: string }>;
	};
	if (result.Status !== 0 && !(type === 'TXT' && result.Status === 3))
		throw new Error(`${type} lookup for ${name}: DNS status ${result.Status}`);
	return result;
}
