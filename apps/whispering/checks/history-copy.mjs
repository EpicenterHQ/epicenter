// Run after bun run build with bun --install=force checks/history-copy.mjs.
// Use only the built UI, sample recordings and an in-memory clipboard.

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
		const note = {
			status: 'copied',
			durationMs: 1000,
			original: 'Um, save this part only.',
		};
		const models = ['TDT', 'Whisper', 'Unified'].map((id) => ({
			id,
			name: id,
			sizeBytes: 730_000_000,
			streaming: id === 'Unified',
			downloaded: id !== 'Unified',
		}));
		const answers = {
			'plugin:epicenter-transcription|list_models': models,
			recordings_list: [
				{ id: 'c', at: 500, audio: true, note, text: '' },
				{ id: 'b', at: 1000, audio: true, note, text: 'Checked transcript' },
				{ id: 'a', at: 2000, audio: true, note, text: 'Open transcript' },
			],
			settings_read: {
				'transcription.local.model': 'TDT',
				'transcription.livePreview': true,
			},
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
				if (name === 'recording_reveal') window.revealed = args;
				if (name === 'settings_update') {
					answers.settings_read = { ...answers.settings_read, ...args.change };
					return answers.settings_read;
				}
				if (name === 'plugin:epicenter-transcription|download_model') {
					await new Promise((resolve) => {
						window.finishDownload = resolve;
					});
					models.find((model) => model.id === args.modelId).downloaded = true;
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
	await reader.getByRole('button', { name: 'Recording actions' }).click();
	const reveal = page
		.getByRole('list', { name: 'Recording actions' })
		.getByText(/^Show in (Finder|folder)$/);
	await reveal.click();
	await reveal.waitFor({ state: 'hidden' });
	assert.deepEqual(await page.evaluate(() => window.revealed), {
		id: 'a',
		hasTranscript: true,
	});
	const original = reader.getByText('Um, save this part only.');
	const selectOriginal = () =>
		original.evaluate((node) => {
			window
				.getSelection()
				.setBaseAndExtent(node.firstChild, 4, node.firstChild, 18);
		});
	await selectOriginal();
	await reader.getByRole('button', { name: 'Copy selection' }).waitFor();
	await page.keyboard.press('ControlOrMeta+k');
	const palette = page.getByRole('dialog');
	for (const name of [
		/Play open recording/,
		/Transcribe open recording again/,
		/Show in (Finder|folder)/,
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

	// A selection across the player copies only words, even with native Copy.
	await page.goto('https://app.test/recordings?id=a');
	await original.waitFor();
	await reader.evaluate((node) => {
		const [text, raw] = node.querySelectorAll('p.select-text');
		window
			.getSelection()
			.setBaseAndExtent(text.firstChild, 5, raw.firstChild, 7);
		window.addEventListener(
			'copy',
			(event) => {
				window.copied = event.clipboardData.getData('text/plain');
				event.preventDefault();
			},
			{ once: true },
		);
	});
	await page.keyboard.press('ControlOrMeta+c');
	assert.equal(
		await page.evaluate(() => window.copied),
		'transcript\n\nUm, sav',
	);

	// An edited note may have only its original left.
	await page.goto('https://app.test/recordings?id=c');
	await selectOriginal();
	await reader.getByRole('button', { name: 'Copy selection' }).click();
	assert.deepEqual(await page.evaluate(() => window.writes), [
		'save this part',
	]);
	await selectOriginal();
	await page.keyboard.press('ControlOrMeta+k');
	await palette.getByRole('button', { name: /Copy selection/ }).click();
	assert.deepEqual(await page.evaluate(() => window.writes), [
		'save this part',
		'save this part',
	]);
	await reader.getByRole('button', { name: 'Recording actions' }).click();
	await page.getByText('Transcribe again…', { exact: true }).click();
	await page.getByText('Transcribe this recording again?').waitFor();
	assert.ok(
		await page.evaluate(() => !window.calls.includes('recording_transcribe')),
	);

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
	await page
		.getByText('Whispering keeps audio and transcripts until you delete them.')
		.waitFor();

	// While Unified downloads, choose a different installed model.
	await page.setViewportSize({ width: 1160, height: 820 });
	await page.goto('https://app.test/settings#transcription');
	await page.getByRole('button', { name: /Download ·/ }).click();
	await page.waitForFunction(() => !!window.finishDownload);
	const use = page.getByRole('button', { name: 'Use', exact: true });
	await use.click();
	await page.waitForFunction(() => window.calls.includes('settings_update'));
	await page.evaluate(() => window.finishDownload());
	await use.nth(1).waitFor();
	assert.equal(
		await page.evaluate(
			() => window.calls.filter((n) => n === 'settings_update').length,
		),
		1,
	);
	assert.equal(await page.locator('#live-preview').count(), 0);
	await use.nth(1).click();
	await page.locator('#live-preview').waitFor();

	// The palette must not subscribe to History to offer Copy latest.
	await page.goto('https://app.test/cleanup');
	await page.getByRole('textbox', { name: 'Dictionary' }).fill('Epicenter');
	await page.waitForFunction(() => window.calls.includes('text_file_write'));
	await page.keyboard.press('ControlOrMeta+k');
	await palette.getByRole('button', { name: /Copy latest/ }).click();
	await page.waitForFunction(() =>
		window.calls.includes('recording_copy_latest'),
	);
	assert.ok(
		await page.evaluate(() => !window.calls.includes('recordings_list')),
	);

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
