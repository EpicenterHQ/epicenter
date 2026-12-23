import { expect, test } from 'bun:test';

import { chromium, webkit } from 'playwright';
for (const engine of [chromium, webkit]) {
	test(
		engine.name() + ' reloads native edits after committed resolves',
		async () => {
			const build = await Bun.build({
				entrypoints: [import.meta.dir + '/../dist/index.js'],
				target: 'browser',
			});
			if (!build.success) throw new AggregateError(build.logs);
			const js = await build.outputs[0]!.text();
			const browser = await engine.launch();
			try {
				const page = await browser.newPage();
				await page.route('**/*', (route) =>
					route.request().url().endsWith('/client.js')
						? route.fulfill({ contentType: 'text/javascript', body: js })
						: route.fulfill({
								contentType: 'text/html',
								body: '<title>Documents</title>',
							}),
				);
				await page.goto('https://document.example/');
				const run = (write: boolean) =>
					page.evaluate(async (write) => {
						const url = '/client.js';
						const { local } = await import(url);
						const notes = (await local.document('notes')).data;
						if (write) {
							if (
								(
									await notes.set('a', {
										fields: { title: 'Shopping' },
										body: 'Milk',
									})
								).error
							)
								throw Error('Save failed');
							notes.node('a').insert(4, ' and honey');
							if ((await notes.committed()).error) throw Error('Save failed');
						}
						return notes.get('a');
					}, write);
				await run(true);
				await page.reload();
				expect(await run(false)).toEqual({
					fields: { title: 'Shopping' },
					body: 'Milk and honey',
				});
				expect(
					await page.evaluate(async () => {
						const url = '/client.js';
						const { local } = await import(url);
						Object.defineProperty(window, 'indexedDB', {
							get() {
								throw new DOMException('Blocked', 'SecurityError');
							},
						});
						return (await local.documents()).error?.name;
					}),
				).toBe('DiscoveryUnavailable');
			} finally {
				await browser.close();
			}
		},
		15000,
	);
}
