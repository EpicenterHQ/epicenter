import { expect, test } from 'bun:test';
import worker from './worker.js';

// Return the path requested from the static build instead of reading the disk.
const serve = (url) =>
	worker.fetch(new Request(url), {
		ASSETS: {
			fetch(request) {
				return new URL(request.url).pathname;
			},
		},
	});
test('each domain and the PR preview open the right document', async () => {
	expect(await serve('https://epicenter.so/')).toBe('/');
	expect(await serve('https://epicenter.md/')).toBe('/developers/');
	expect(await serve('https://preview.workers.dev/developers/')).toBe(
		'/developers/',
	);
	for (const file of ['robots.txt', 'sitemap.xml']) {
		expect(await serve(`https://epicenter.md/${file}`)).toBe(
			`/developers/${file}`,
		);
		expect(await serve(`https://epicenter.so/${file}`)).toBe(`/${file}`);
	}
});
test('Whispering stays on .so and preserves query parameters', async () => {
	const response = await serve('https://epicenter.md/whispering/?from=app');
	expect(response.headers.get('location')).toBe(
		'https://epicenter.so/whispering/?from=app',
	);
});
