// Run against the dev server or a preview of the static build, never a user's profile.
import assert from 'node:assert/strict';

import { chromium } from 'playwright-core@1.65.2';

const browser = await chromium.launch({
	executablePath: process.env.CHROME_EXECUTABLE,
	args: [
		'--use-fake-device-for-media-stream',
		'--use-fake-ui-for-media-stream',
	],
});
try {
	const page = await browser.newPage();
	page.setDefaultTimeout(8000);
	const errors = [];
	page.on('pageerror', (error) => errors.push(error.message));
	const button = (name) => page.getByRole('button', { name, exact: true });
	const transcript = page.getByLabel('Transcript', { exact: true });
	await page.goto(process.argv[2] ?? 'http://localhost:1420/');
	await button('Record').click();
	await page.waitForTimeout(600);
	await button('Stop & save').click();
	await transcript.fill('Friday at three');
	await button('Save transcript').click();
	const row = page.getByRole('button', { name: /Friday at three/ });
	await row.waitFor();
	await page.reload();
	await row.click();
	assert.equal(await transcript.inputValue(), 'Friday at three');
	await page.waitForFunction(
		() => document.querySelector('audio')?.readyState >= 1,
	);
	await page.getByLabel('Search transcripts').fill('missing');
	await page.getByText('No matching recordings.').waitFor();
	await page.getByLabel('Search transcripts').clear();
	await button('Delete').click();
	await page
		.getByRole('alertdialog')
		.getByRole('button', { name: 'Delete' })
		.click();
	await page.getByText('Your first recording will appear here.').waitFor();
	await page.reload();
	await page.getByText('Your first recording will appear here.').waitFor();
	assert.deepEqual(errors, []);
} finally {
	await browser.close();
}
