// Run after bun run build with bun --install=force checks/history-copy.mjs.
// Use only the built UI, sample recordings and an in-memory clipboard.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core@1.65.2';

const browser = await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE });
try {
	const page = await browser.newPage({ viewport: { width: 1160, height: 820 } });
	page.setDefaultTimeout(5000);
	await page.route('**/*', route => {
		const url = new URL(route.request().url());
		if (url.origin !== 'https://app.test') return route.abort();
		const file = url.pathname.startsWith('/_app/') ? url.pathname : '/index.html';
		return route.fulfill({ path: import.meta.dir + '/../build' + file });
	});
	await page.addInitScript(() => {
		const note = { status: 'copied', durationMs: 1000, original: 'Um, save this part only.' };
		const answers = {
			recordings_list: [
				{ id: 'b', at: 1000, audio: true, note, text: 'Checked transcript' },
				{ id: 'a', at: 2000, audio: true, note, text: 'Open transcript' },
			],
			dictations_list: [{
				id: '2026-12-14T09-12-00-001Z-12345678', at: 3000,
				body: 'Only these words.', version: 'approved', delivery: null,
			}],
			dictation_destination: 'https://studio.example.ts.net/#e22d015a-cf87-49a3-ae38-76012e0fd750',
			settings_read: {}, needs_list: [], microphone_read: { kind: 'idle' },
			'plugin:event|listen': 1,
		};
		window.isTauri = true;
		window.__TAURI_INTERNALS__ = {
			invoke: async (name, args) => {
				if (name === 'dictation_keep') {
					if (window.failSave) throw 'Could not write to disk';
					window.saved.push(args);
					return 'saved-1';
				}
				if (name === 'dictation_send') {
					window.sent.push(args);
					throw 'Couldn’t reach Epicenter. Check your connection and your Epicenter link.';
				}
				return answers[name] ?? null;
			},
			transformCallback: () => 1, convertFileSrc: () => '',
			metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
		};
		window.writes = [];
		window.saved = [];
		window.sent = [];
		Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => window.writes.push(text) } });
	});

	const copy = /^Copy\b(?! latest)/i;
	const reader = page.getByRole('complementary', { name: 'Recording' });
	await page.goto('https://app.test/recordings?id=a');
	await reader.getByText('Open transcript').waitFor();
	await reader.getByText('Um, save this part only.').evaluate(node => {
		const range = document.createRange();
		range.setStart(node.firstChild, 4);
		range.setEnd(node.firstChild, 18);
		window.getSelection().removeAllRanges();
		window.getSelection().addRange(range);
	});
	await reader.getByRole('button', { name: 'Save selection…' }).waitFor();
	await page.keyboard.press('ControlOrMeta+k');
	const palette = page.getByRole('dialog');
	for (const name of [/Play open recording/, /Transcribe open recording again/, /Delete open recording/, /Copy selection/, /Copy latest/]) {
		await palette.getByRole('button', { name }).waitFor();
	}
	await palette.getByRole('button', { name: 'Save selection…' }).click();
	const draft = page.getByLabel('Text to save');
	assert.equal(await draft.inputValue(), 'save this part');
	const save = page.getByRole('button', { name: 'Save', exact: true });
	await page.evaluate(() => { window.failSave = true; });
	await save.click();
	await page.getByRole('alert').filter({ hasText: 'Could not write to disk' }).waitFor();
	assert.equal(await draft.inputValue(), 'save this part');
	await page.evaluate(() => { window.failSave = false; });
	await save.click();
	await draft.waitFor({ state: 'hidden' });
	assert.deepEqual(await page.evaluate(() => window.saved), [{ body: 'save this part', recordedAt: new Date(2000).toISOString() }]);
	assert.deepEqual(await page.evaluate(() => window.sent), []);
	await page.getByRole('button', { name: /select recordings/i }).click();
	await page.getByText('Checked transcript', { exact: true }).click();
	await page.setViewportSize({ width: 390, height: 844 });
	await reader.waitFor({ state: 'hidden' });
	await page.getByRole('button', { name: copy }).click();
	await page.keyboard.press('ControlOrMeta+c');
	await page.keyboard.press('ControlOrMeta+k');
	await page.getByRole('dialog').getByRole('button', { name: copy }).click();
	assert.deepEqual(await page.evaluate(() => window.writes), Array(3).fill('Checked transcript'));

	await page.goto('https://app.test/recordings?kept');
	await page.getByText('Only these words.', { exact: true }).click();
	const review = page.getByRole('button', { name: 'Send a copy…', exact: true });
	await review.click();
	assert.deepEqual(await page.evaluate(() => window.sent), []);
	await page.getByRole('button', { name: 'Send a copy', exact: true }).click();
	await page.getByRole('alert').filter({ hasText: 'Couldn’t reach Epicenter' }).waitFor();
	await page.getByRole('button', { name: 'Close', exact: true }).click();
	await review.waitFor();
	assert.equal(await page.getByText(/Queued|Retry|outbox/i).count(), 0);
	assert.deepEqual(await page.evaluate(() => window.sent), [{
		id: '2026-12-14T09-12-00-001Z-12345678', version: 'approved',
		link: 'https://studio.example.ts.net/#e22d015a-cf87-49a3-ae38-76012e0fd750',
	}]);
} finally {
	await browser.close();
}
