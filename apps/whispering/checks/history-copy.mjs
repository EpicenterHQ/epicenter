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
		const setup = location.search === '?setup';
		if (setup) {
			answers.settings_transcriber = { kind: 'local', model: 'Unified' };
			answers.settings_read['transcription.local.model'] = 'Unified';
			answers.settings_read['shortcut.toggle'] = 'Alt+Shift+Command+KeyJ';
			answers.settings_read['output.paste'] = true;
			answers.recordings_list = [];
			answers.needs_list = [{ need: 'model' }, { need: 'accessibility' }];
		}
		if (location.search === '?denied')
			answers.needs_list = [{ need: 'microphone' }];
		if (location.search === '?server')
			answers.needs_list = [{ need: 'server' }];
		if (location.search === '?opening')
			answers.microphone_read = { kind: 'opening' };
		const callbacks = [];
		const listeners = new Map();
		const emit = (event, payload) => listeners.get(event)?.({ event, payload });
		let take = 0;
		window.isTauri = true;
		window.__TAURI_INTERNALS__ = {
			invoke: async (name, args) => {
				window.calls.push(name);
				if (name === 'plugin:event|listen')
					listeners.set(args.event, callbacks[args.handler]);
				if (name === 'microphone_press') {
					if (args.press.kind === 'start') {
						emit('microphone', {
							kind: 'listening',
							id: String(++take),
							startedAt: Date.now(),
							level: 0,
						});
					} else {
						emit('microphone', { kind: 'idle' });
						answers.recordings_list.push({
							id: args.press.id,
							at: Date.now(),
							audio: true,
							note: take === 1 ? null : { status: 'copied', durationMs: 1000 },
							text: take === 1 ? '' : 'My own first sentence.',
						});
						emit('recordings-changed', null);
					}
					return { recording: args.press.kind === 'start', id: String(take) };
				}
				if (name === 'epicenter_status')
					return { flow: window.flow ?? { state: 'idle' } };
				if (name === 'epicenter_connect') {
					window.flow = {
						state: 'pending',
						capability: args.capability,
						verificationUri: 'https://app.test/device',
						userCode: 'LOCALTEST',
					};
					return window.flow;
				}
				if (name === 'epicenter_cancel') window.flow = null;
				if (name === 'recording_reveal') window.revealed = args;
				if (name === 'settings_update') {
					answers.settings_read = { ...answers.settings_read, ...args.change };
					return answers.settings_read;
				}
				if (name === 'plugin:epicenter-transcription|download_model') {
					if (setup && !window.retried) {
						window.retried = true;
						throw 'Download interrupted';
					}
					if (setup) answers.needs_list = [{ need: 'accessibility' }];
					await new Promise((resolve) => {
						window.finishDownload = resolve;
					});
					models.find((model) => model.id === args.modelId).downloaded = true;
				}
				return structuredClone(answers[name] ?? null);
			},
			transformCallback: (fn) => callbacks.push(fn) - 1,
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

	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('https://app.test/?setup');
	const start = page.getByRole('button', {
		name: 'Start recording',
		exact: true,
	});
	await page.getByRole('heading', { name: 'Set up dictation' }).waitFor();
	assert.equal(await start.count(), 0);
	await page.getByRole('link', { name: 'Set up paste' }).waitFor();
	await page.getByRole('button', { name: /Download ·/ }).click();
	await page.getByRole('button', { name: /Try again/ }).click();
	await page.getByRole('progressbar').waitFor();
	await page.evaluate(() => window.finishDownload());
	await page.getByText('Click the microphone', { exact: true }).waitFor();
	assert.ok(await start.isEnabled());
	assert.equal(await page.getByText('Pastes at the cursor').count(), 0);
	assert.ok(
		await page.evaluate(() => !window.calls.includes('epicenter_connect')),
	);
	const stop = page.getByRole('button', {
		name: 'Stop recording',
		exact: true,
	});
	await start.click();
	await stop.click();
	await page.getByText('No transcript', { exact: true }).first().waitFor();
	assert.equal(
		await page.getByText('Your first sentence', { exact: true }).count(),
		0,
	);
	await start.click();
	await stop.click();
	await page.getByRole('heading', { name: 'Your first sentence' }).waitFor();
	await page.getByText('My own first sentence.', { exact: true }).waitFor();
	await page
		.getByText('Copied to your clipboard. Paste it in any app.')
		.waitFor();
	await page.getByRole('heading', { name: 'Try it in another app' }).waitFor();
	assert.equal(
		await page.getByText('No transcript', { exact: true }).count(),
		0,
	);
	await page.getByRole('button', { name: 'Continue to Home' }).click();
	await page.getByText('Ready to dictate').waitFor();
	await page.goto('https://app.test/?opening');
	await page
		.getByText('If prompted, allow microphone access to start recording.')
		.waitFor();
	assert.ok(await start.isDisabled());
	await page.goto('https://app.test/?denied');
	await page.getByText('Microphone access needed').waitFor();
	assert.ok(await start.isDisabled());
	await page.goto('https://app.test/?server');
	await page.getByText('Record audio only').waitFor();
	assert.ok(await start.isEnabled());
	await page.setViewportSize({ width: 1160, height: 820 });

	const copy = /^Copy\b(?! latest)/i;
	const reader = page.getByRole('complementary', { name: 'Recording' });
	await page.goto('https://app.test/recordings?id=a');
	await reader.getByText('Open transcript').waitFor();
	await reader.getByRole('button', { name: 'Recording actions' }).click();
	const reveal = page
		.getByRole('menu', { name: 'Recording actions' })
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
	const jump = page.getByRole('combobox', { name: 'Jump to section' });
	await jump.waitFor();
	await page.waitForFunction(() => window.calls.includes('recordings_list'));
	assert.deepEqual(await legacyCalls(), []);
	await page
		.getByText('Whispering keeps audio and transcripts until you delete them.')
		.waitFor();

	// While Unified downloads, choose a different installed model.
	await jump.click();
	await page.getByRole('option', { name: 'Dictionary', exact: true }).click();
	await page.waitForURL('**/settings#dictionary');
	await page.setViewportSize({ width: 1160, height: 820 });
	const nav = page.getByRole('navigation', { name: 'Settings sections' });
	await nav.getByRole('link', { name: 'Epicenter account' }).waitFor();
	await nav.getByRole('link', { name: 'Dictation', exact: true }).click();
	await page.waitForURL('**/settings#dictation');
	await page.getByRole('button', { name: 'TDT', exact: true }).click();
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
	await page.goto('https://app.test/settings#dictionary');
	// Hash navigation stays in the same document. Start with an empty query cache.
	await page.reload();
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

	// The three choices persist independently. Neither selection grants access.
	await page.goto('https://app.test/settings');
	await page.reload();
	const choose = async (id, name) => {
		await page.locator('#' + id).click();
		await page.getByRole('option', { name, exact: true }).click();
	};
	await choose('provider', 'Custom server');
	await page.locator('#api-key').waitFor();
	const server = page.locator('form').filter({ has: page.locator('#api-key') });
	await server.locator('input[type=url]').fill('http://remote.example/v1');
	await server.getByRole('button', { name: 'Save', exact: true }).click();
	await page.getByText(/Use HTTPS for remote servers/).waitFor();
	await choose('cleanup-provider', 'Custom server');
	await page.locator('#cleanup-model').waitFor();
	await choose('provider', 'This device');
	await page.locator('#api-key').waitFor({ state: 'hidden' });
	assert.ok(await page.locator('#cleanup-model').isVisible());
	await choose('cleanup-provider', 'Epicenter Intelligence');
	await choose('preferences-source', 'Epicenter Cloud');
	assert.ok(
		await page.evaluate(() => !window.calls.includes('epicenter_connect')),
	);
	for (const [name, capability] of [
		['Connect Epicenter', null],
		['Connect shared preferences', 'data'],
		['Connect Intelligence', 'intelligence'],
	]) {
		if (capability === 'data') await choose('cleanup-provider', 'Off');
		if (capability === 'intelligence') {
			await choose('preferences-source', 'None');
			await choose('cleanup-provider', 'Epicenter Intelligence');
		}
		if (!capability) {
			assert.equal(
				await page
					.getByRole('button', {
						name: /^Connect (Intelligence|shared preferences)$/,
					})
					.count(),
				0,
			);
		}
		await page
			.locator('#dictation')
			.getByRole('button', { name, exact: true })
			.click();
		await page.waitForURL('**/settings#account');
		await page.getByText('LOCALTEST', { exact: true }).waitFor();
		assert.equal(await page.evaluate(() => window.flow.capability), capability);
		await page.getByRole('button', { name: 'Cancel', exact: true }).click();
		await page
			.getByText('LOCALTEST', { exact: true })
			.waitFor({ state: 'hidden' });
	}
	await choose('preferences-source', 'Personal Home');
	await page.getByLabel('Epicenter address').waitFor();
	await choose('preferences-source', 'None');
	await page.getByLabel('Epicenter address').waitFor({ state: 'hidden' });
	await choose('cleanup-provider', 'Off');
	await page.getByLabel('Cleanup instructions').waitFor({ state: 'hidden' });
} finally {
	await browser.close();
}
