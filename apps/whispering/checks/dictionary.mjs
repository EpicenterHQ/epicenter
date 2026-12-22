// Run after bun run build with bun --install=force checks/dictionary.mjs.
// Simulate the Epicenter actions without touching a real dictionary.

import assert from 'node:assert/strict';

import { chromium } from 'playwright-core@1.65.2';

const browser = await chromium.launch({
	executablePath: process.env.CHROME_EXECUTABLE,
});
try {
	const page = await browser.newPage({
		viewport: { width: 1160, height: 820 },
	});
	page.setDefaultTimeout(5000);
	await page.route('**/*', (route) => {
		const url = new URL(route.request().url());
		if (url.origin !== 'https://app.test') return route.abort();
		const file = url.pathname.startsWith('/_app/')
			? url.pathname
			: '/index.html';
		return route.fulfill({ path: `${import.meta.dir}/../build${file}` });
	});
	await page.addInitScript(() => {
		const answers = {
			settings_read: {},
			needs_list: [],
			microphone_read: { kind: 'idle' },
			'plugin:event|listen': 1,
		};
		window.isTauri = true;
		window.__TAURI_INTERNALS__ = {
			invoke: async (name, args) => {
				window.calls.push(name);
				if (name === 'home_snapshot')
					return JSON.parse(localStorage.getItem('snapshot'));
				if (name === 'home_update') {
					if (args.save)
						await new Promise((resolve) => {
							window.finishSave = resolve;
						});
					const updated = args.address && {
						home: args.address,
						revision: args.save ? 'three' : window.changed ? 'two' : 'one',
						text:
							args.save?.text ??
							(window.changed ? 'New spelling' : 'First spelling'),
					};
					localStorage.setItem('snapshot', JSON.stringify(updated));
					return updated;
				}
				return structuredClone(answers[name] ?? null);
			},
			transformCallback: () => 1,
			convertFileSrc: () => '',
			metadata: {
				currentWindow: { label: 'main' },
				currentWebview: { label: 'main' },
			},
		};
		window.calls = [];
	});

	// A reload restores unsent text. Refresh may change the confirmed copy
	// underneath it, and typing while saving must survive the acknowledgment.
	await page.goto('https://app.test/cleanup');
	await page.getByLabel('Epicenter address').fill('https://home.example');
	await page.getByRole('button', { name: 'Connect', exact: true }).click();
	const dictionary = page.getByRole('textbox', {
		name: 'Epicenter dictionary',
		exact: true,
	});
	await dictionary.fill('Unsent');
	await page.reload();
	assert.equal(await dictionary.inputValue(), 'Unsent');
	await page.evaluate(() => (window.changed = true));
	await page.getByRole('button', { name: 'Refresh', exact: true }).click();
	await page.getByText('Use reviewed draft').waitFor();
	assert.equal(await dictionary.inputValue(), 'Unsent');
	await dictionary.fill('Reviewed');
	await page.getByText('Use reviewed draft').click();
	await page.getByText('Save to Epicenter').click();
	await page.waitForFunction(() => !!window.finishSave);
	await dictionary.fill('Later words');
	await page.evaluate(() => window.finishSave());
	await page.getByText('Saved to Epicenter.').waitFor();
	await page.reload();
	assert.equal(await dictionary.inputValue(), 'Later words');
	await page.getByText('Discard draft').click();
	assert.equal(await dictionary.inputValue(), 'Reviewed');
} finally {
	await browser.close();
}
