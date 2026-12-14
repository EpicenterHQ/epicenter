#!/usr/bin/env bun
/** Exercise the public hostnames, including Cloudflare's redirects and assets. */
import assert from 'node:assert/strict';

async function read(url: string) {
	const response = await fetch(url, {
		redirect: 'manual',
		signal: AbortSignal.timeout(10000),
	});
	assert.equal(response.status, 200, url);
	return response.text();
}

async function verify() {
	for (const domain of ['epicenter.so', 'epicenter.md']) {
		const root = `https://${domain}/`;
		const html = await read(root);
		assert(
			html.includes(`rel="canonical" href="${root}"`),
			`Wrong homepage at ${root}`,
		);
		assert(
			(await read(`${root}robots.txt`)).includes(`Sitemap: ${root}sitemap.xml`),
			root,
		);
		assert(
			(await read(`${root}sitemap.xml`)).includes(`<loc>${root}</loc>`),
			root,
		);
		const css = html.match(/href="(\/_astro\/[^"]+\.css)"/)?.[1];
		assert(css, `Missing stylesheet at ${root}`);
		assert((await read(new URL(css, root).href)).length > 0, css);
	}
	const redirect = await fetch('https://epicenter.md/whispering/?from=smoke', {
		redirect: 'manual',
		signal: AbortSignal.timeout(10000),
	});
	assert.equal(redirect.status, 301);
	assert.equal(
		redirect.headers.get('location'),
		'https://epicenter.so/whispering/?from=smoke',
	);
	await read('https://epicenter.so/whispering/');
	const feed = await fetch('https://epicenter.so/whispering/latest.json', {
		redirect: 'manual',
		signal: AbortSignal.timeout(10000),
	});
	const manifest = Bun.file(
		new URL('../public/whispering/latest.json', import.meta.url),
	);
	if (await manifest.exists()) {
		assert.equal(feed.status, 200);
		assert.deepEqual(await feed.json(), await manifest.json());
	} else assert.equal(feed.status, 204);
}

for (let attempt = 1; ; attempt++) {
	try {
		await verify();
		break;
	} catch (error) {
		if (attempt >= 3) throw error;
		await Bun.sleep(5000);
	}
}
