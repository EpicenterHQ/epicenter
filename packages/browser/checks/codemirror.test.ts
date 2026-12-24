import { expect, test } from 'bun:test';

import { chromium, webkit } from 'playwright';

for (const engine of [chromium, webkit])
	test(
		engine.name() +
			' edits a collection body through CodeMirror without native Yjs',
		async () => {
			const bundle = await Bun.build({
				entrypoints: [import.meta.dir + '/notebook.ts'],
				target: 'browser',
			});
			if (!bundle.success) throw new AggregateError(bundle.logs);
			const js = await bundle.outputs[0]!.text();
			const browser = await engine.launch();
			try {
				const page = await browser.newPage();
				const errors: string[] = [];
				page.on('pageerror', (error) => errors.push(error.message));
				page.setDefaultTimeout(3000);
				await page.route('**/*', (route) =>
					route.request().url().endsWith('/editor.js')
						? route.fulfill({ contentType: 'text/javascript', body: js })
						: route.fulfill({
								contentType: 'text/html',
								body: '<script type="module" src="/editor.js"></script>',
							}),
				);
				await page.goto('https://editor.example/');
				const content = page.locator('.cm-content');
				await content.waitFor();
				const invoke = (method: string) =>
					page.evaluate(async (name) => {
						const url = '/editor.js';
						return (await import(url))[name]();
					}, method);
				expect(await invoke('merge')).toEqual({
					merged: 'A mi!ddle Z',
					received: 'A mi!ddle Z',
					cursor: 5,
					count: 3,
					drafts: [],
				});
				await content.focus();
				await page.keyboard.press('Control+End');
				await page.keyboard.type('x');
				await page.keyboard.press('Backspace');
				await page.keyboard.type('?');
				const saved = await invoke('saved');
				expect(saved).toContain('?');
				expect(saved.replace('?', '')).toBe('📘A mi!ddle Z');
				await page.reload();
				await content.waitFor();
				expect(await invoke('saved')).toBe(saved);
				expect(await invoke('remove')).toEqual([saved]);
				expect(await content.count()).toBe(0);
				expect(errors).toEqual([]);
			} finally {
				await browser.close();
			}
		},
		15000,
	);
