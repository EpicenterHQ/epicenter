// bun --install=fallback checks/browser-history.mjs [preview URL]
// Fresh origins only. A synthetic microphone and intercepted server keep
// every clip, dictionary and transcript inside this disposable context.
import assert from 'node:assert/strict';

import { chromium } from 'playwright-core@1.65.2';

const browser = await chromium.launch({
	executablePath: process.env.CHROME_EXECUTABLE,
	args: [
		'--use-fake-device-for-media-stream',
		'--use-fake-ui-for-media-stream',
	],
});
const origin = process.argv[2] ?? 'http://localhost:1420/';
try {
	for (const width of [1120, 375]) {
		const page = await browser.newPage({ viewport: { width, height: 760 } });
		page.setDefaultTimeout(8000);
		const errors = [];
		page.on('pageerror', (error) => errors.push(error.message));
		let uploads = 0;
		const endpoint = 'https://example.test/v1/audio/transcriptions';
		await page.route(endpoint, (route) => {
			uploads++;
			const body = route.request().postDataBuffer().toString('latin1');
			assert.ok(body.includes('recording.webm'));
			assert.ok(body.includes('Epicenter.'));
			assert.ok(!body.includes('private correction'));
			return route.fulfill({
				headers: { 'Access-Control-Allow-Origin': new URL(origin).origin },
				json: { text: 'Friday at three' },
			});
		});
		const button = (name) => page.getByRole('button', { name, exact: true });
		const reader = page.getByRole('complementary', { name: 'Recording' });
		const nav = async (name) => {
			if (width < 768) await button('Whispering').click();
			await button(name).click();
			await page.getByRole('heading', { name, exact: true }).waitFor();
		};
		await page.addInitScript(() => {
			window.writes = [];
			Object.defineProperty(navigator, 'clipboard', {
				value: { writeText: async (text) => window.writes.push(text) },
			});
		});
		await page.goto(origin);
		await nav('Settings');
		await page.getByLabel('Transcription URL (optional)').fill(endpoint);
		const dictionary = page.getByLabel('Personal dictionary');
		await dictionary.fill('Epicenter\nprivate correction -> fixed');
		await button('Save dictionary').click();
		await page.getByText('Saved in this browser').waitFor();
		await nav('Home');
		await button('Start recording').click();
		await page.getByRole('button', { name: /^Cancel/ }).click();
		await button('Start recording').waitFor();
		assert.equal(await page.getByRole('region', { name: 'Latest' }).count(), 0);
		await button('Start recording').click();
		await button('Stop recording').last().waitFor();
		await page.waitForTimeout(850);
		if (width > 768) {
			await nav('History');
			await button('Stop').click();
			await page.getByRole('button', { name: /Audio only/ }).click();
		} else {
			await button('Stop recording').last().click();
			await page
				.getByRole('region', { name: 'Latest' })
				.locator('a[href*="?id="]')
				.click();
		}
		await reader.getByRole('button', { name: 'Play' }).click();
		await page.waitForFunction(() =>
			[...document.querySelectorAll('[role=progressbar]')].some(
				(el) => Number(el.getAttribute('aria-valuenow')) > 0,
			),
		);
		assert.equal(uploads, 0);
		if (width > 768) {
			await reader.getByRole('button', { name: 'Transcribe' }).click();
			await page
				.getByRole('alertdialog')
				.getByRole('button', { name: 'Send' })
				.waitFor();
			assert.equal(uploads, 0);
			await page
				.getByRole('alertdialog')
				.getByText(endpoint, { exact: false })
				.waitFor();
			await page.keyboard.press('Escape');
			await page.getByRole('alertdialog').waitFor({ state: 'hidden' });
			assert.equal(uploads, 0);
			await reader.getByRole('button', { name: 'Transcribe' }).click();
			await button('Send').click();
			await reader.getByText('Friday at three').waitFor();
			assert.equal(uploads, 1);
		} else {
			await button('Write transcript').click();
			await page
				.getByLabel('Transcript', { exact: true })
				.fill('Friday at three');
			await button('Save transcript').click();
		}
		await button('Edit transcript').click();
		await page.getByLabel('Transcript', { exact: true }).fill('Friday at four');
		await button('Save transcript').click();
		await reader.getByText('Friday at four').waitFor();
		await reader.getByText('Friday at three').waitFor();
		if (width > 768) {
			const copyLatest = async () => {
				await page.keyboard.press('ControlOrMeta+k');
				await page.getByRole('option', { name: /Copy latest/ }).click();
			};
			await copyLatest();
			await page.waitForFunction(() => window.writes.length === 1);
			await nav('Home');
			await button('Start recording').click();
			await button('Stop recording').last().waitFor();
			await page.waitForTimeout(850);
			await button('Stop recording').last().click();
			await nav('History');
			await page.getByRole('button', { name: /Audio only/ }).waitFor();
			await copyLatest();
			await page.getByText('The latest recording has no transcript.').waitFor();
			assert.deepEqual(await page.evaluate(() => window.writes), [
				'Friday at four',
			]);
			assert.equal(uploads, 1);
			await page.getByRole('button', { name: /Audio only/ }).click();
			await button('Recording actions').click();
			await page.getByRole('menuitem', { name: /Delete recording/ }).click();
			await page
				.getByRole('alertdialog')
				.getByRole('button', { name: 'Delete' })
				.click();
			await reader.waitFor({ state: 'hidden' });
		}
		await page.reload();
		const search = page.getByRole('searchbox');
		await search.fill('missing');
		await page.getByText('No matching recordings.').waitFor();
		await search.fill('four');
		await page.getByRole('button', { name: /Friday at four/ }).click();
		await button('Recording actions').click();
		const download = page.waitForEvent('download');
		await page.getByRole('menuitem', { name: 'Download audio' }).click();
		const file = await download;
		assert.match(file.suggestedFilename(), /Z-[a-z0-9]{8}\.webm$/);
		assert.ok(Bun.file(await file.path()).size > 0);
		await button('Recording actions').click();
		await page.getByRole('menuitem', { name: /Delete recording/ }).click();
		await page
			.getByRole('alertdialog')
			.getByRole('button', { name: 'Delete' })
			.click();
		await reader.waitFor({ state: 'hidden' });
		await page.reload();
		await page.getByText('No recordings yet').waitFor();
		await nav('Settings');
		await page.getByText('Save dictionary').waitFor();
		assert.equal(
			await dictionary.inputValue(),
			'Epicenter\nprivate correction -> fixed',
		);
		assert.equal(
			await page.getByLabel('Transcription URL (optional)').inputValue(),
			'',
		);
		assert.deepEqual(errors, []);
		console.log('Browser library passed at', width);
		await page.close();
	}
} finally {
	await browser.close();
}
