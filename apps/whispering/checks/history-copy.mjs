// Run after bun run build with bun --install=force checks/history-copy.mjs.
// Use only the built UI, sample recordings and an in-memory clipboard.

import { chromium } from 'playwright-core@1.65.2';
import assert from 'node:assert/strict';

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
		const note = {
			status: 'copied',
			durationMs: 1000,
			original: 'Um, save this part only.',
		};
		const answers = {
			recordings_list: [
				{ id: 'b', at: 1000, audio: true, note, text: 'Checked transcript' },
				{ id: 'a', at: 2000, audio: true, note, text: 'Open transcript' },
			],
			settings_read: {},
			needs_list: [],
			microphone_read: { kind: 'idle' },
			'plugin:event|listen': 1,
		};
		window.isTauri = true;
		window.__TAURI_INTERNALS__ = {
			invoke: async (name) => {
				window.calls.push(name);
				return answers[name] ?? null;
			},
			transformCallback: () => 1,
			convertFileSrc: () => '',
			metadata: {
				currentWindow: { label: 'main' },
				currentWebview: { label: 'main' },
			},
		};
		window.writes = [];
		window.calls = [];
		Object.defineProperty(navigator, 'clipboard', {
			value: { writeText: async (text) => window.writes.push(text) },
		});
	});

	const copy = /^Copy\b(?! latest)/i;
	const reader = page.getByRole('complementary', { name: 'Recording' });
	await page.goto('https://app.test/recordings?id=a');
	await reader.getByText('Open transcript').waitFor();
	await reader.getByText('Um, save this part only.').evaluate((node) => {
		const range = document.createRange();
		range.setStart(node.firstChild, 4);
		range.setEnd(node.firstChild, 18);
		window.getSelection().removeAllRanges();
		window.getSelection().addRange(range);
	});
	await reader.getByRole('button', { name: 'Copy selection' }).waitFor();
	await page.keyboard.press('ControlOrMeta+k');
	const palette = page.getByRole('dialog');
	for (const name of [
		/Play open recording/,
		/Transcribe open recording again/,
		/Delete open recording/,
		/Copy selection/,
		/Copy latest/,
	]) {
		await palette.getByRole('button', { name }).waitFor();
	}
	assert.equal(
		await palette
			.getByRole('button', { name: /Save selection|Save text|Send a copy/ })
			.count(),
		0,
	);
	await palette.getByRole('button', { name: /Copy selection/ }).click();
	await page.waitForFunction(() => window.writes.length === 1);
	assert.deepEqual(await page.evaluate(() => window.writes), [
		'save this part',
	]);
	await page.getByRole('button', { name: /select recordings/i }).click();
	await page.getByText('Checked transcript', { exact: true }).click();
	await page.setViewportSize({ width: 390, height: 844 });
	await reader.waitFor({ state: 'hidden' });
	await page.getByRole('button', { name: copy }).click();
	await page.keyboard.press('ControlOrMeta+c');
	await page.keyboard.press('ControlOrMeta+k');
	await page.getByRole('dialog').getByRole('button', { name: copy }).click();
	assert.deepEqual(await page.evaluate(() => window.writes), [
		'save this part',
		...Array(3).fill('Checked transcript'),
	]);
	const legacyCalls = () =>
		page.evaluate(() =>
			window.calls.filter((name) => /^dictations?_/.test(name)),
		);
	assert.deepEqual(await legacyCalls(), []);

	await page.goto('https://app.test/recordings?kept');
	await page.getByText('Checked transcript', { exact: true }).waitFor();
	assert.equal(await page.getByText(/Saved text|Send a copy/i).count(), 0);
	await page.getByRole('searchbox').fill('checked');
	await page
		.getByText('Open transcript', { exact: true })
		.waitFor({ state: 'hidden' });
	await page.getByText('Checked transcript', { exact: true }).waitFor();
	await page.getByRole('button', { name: 'Open Whispering folder' }).click();
	assert.ok(await page.evaluate(() => window.calls.includes('files_reveal')));
	assert.deepEqual(await legacyCalls(), []);

	await page.goto('https://app.test/settings#storage');
	const nav = page.getByRole('navigation', { name: 'Settings sections' });
	await nav.getByRole('link', { name: 'Storage' }).waitFor();
	assert.equal(await nav.getByRole('link', { name: 'Epicenter' }).count(), 0);
	assert.deepEqual(await legacyCalls(), []);
} finally {
	await browser.close();
}
