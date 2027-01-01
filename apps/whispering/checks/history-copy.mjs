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
	page.on('pageerror', console.error);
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
			recordings_count: 42,
			recordings_list: [
				{ id: 'c', at: 500, audio: true, note, text: '' },
				{ id: 'b', at: 1000, audio: true, note, text: 'Checked transcript' },
				{ id: 'a', at: 2000, audio: true, note, text: 'Open transcript' },
			],
			settings_read: {
				'shortcut.toggle':
					location.pathname === '/settings'
						? 'CommandOrControl+Shift+Semicolon'
						: '',
				'shortcut.cancel': 'Escape',
				'transcription.local.model': 'TDT',
				'transcription.livePreview': true,
			},
			needs_list: [],
			unsaved_list: [],
			microphone_pending: true,
			microphone_read: { kind: 'idle' },
			'plugin:event|listen': 1,
		};
		if (location.search === '?id=a&notCopied') {
			answers.recordings_list[2].note = {
				status: 'failed',
				durationMs: 1,
				problem: 'NotCopied',
				reason:
					'Clipboard changed or unavailable. Copy this text from History.',
			};
		}
		if (location.search === '?long-day') {
			answers.recordings_list = Array.from({ length: 105 }, (_, index) => ({
				id: String(index),
				at: 1000 + index,
				audio: true,
				note,
				text: 'Take ' + index,
			}));
			window.deleted = [];
		}
		const setup = location.pathname === '/' && !location.search;
		if (setup) {
			answers.settings_read['transcription.provider'] = 'local';
			answers.settings_transcriber = { kind: 'local', model: 'Unified' };
			answers.settings_read['transcription.local.model'] = 'Unified';
			answers.settings_read['shortcut.toggle'] = 'Alt+Shift+Command+KeyJ';
			answers.settings_read['output.paste'] = false;
			answers.recordings_list = [];
			answers.needs_list = [{ need: 'model' }];
		}
		if (sessionStorage.interrupted) {
			answers.recordings_list = [
				{ id: 'recovered', at: 500, audio: true, note: null, text: '' },
			];
			answers.needs_list = [];
			answers.settings_read['transcription.provider'] = 'local';
			answers.settings_read['transcription.local.model'] = 'TDT';
			answers.settings_transcriber = { kind: 'local', model: 'TDT' };
		}
		if (location.search === '?blocked') {
			answers.settings_read['output.paste'] = true;
			answers.needs_list = [{ need: 'accessibility' }];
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
		window.emit = emit;
		window.failSave = () => {
			answers.unsaved_list = [
				{ id: 'a', note, text: 'New unsaved words', error: 'Out of space' },
			];
			answers.recordings_list = answers.recordings_list.filter(
				(row) => row.id !== 'a',
			);
			window.recoveryRead = new Promise((resolve) => {
				window.failRecoveryRead = resolve;
			});
			emit('recordings-changed', { id: 'a', note, unsaved: true });
		};
		const listen = (id) =>
			emit('microphone', {
				kind: 'listening',
				id,
				startedAt: Date.now(),
				level: 0,
			});
		window.startOutside = () => listen('outside');
		let take = 0;
		window.isTauri = true;
		window.__TAURI_INTERNALS__ = {
			invoke: async (name, args) => {
				window.calls.push(name);
				if (name === 'files_legacy') return sessionStorage.legacy ?? null;
				if (name === 'files_reveal') window.revealed = args.folder;
				if (name === 'recordings_transcribe') {
					window.queued = args.ids;
					for (const id of args.ids) {
						emit('recordings-changed', {
							id,
							unsaved: false,
							note: { status: 'transcribing', durationMs: 1000 },
						});
					}
					return args.ids.length > 1 ? ['No audio for this take.'] : [];
				}
				if (name === 'recordings_delete') {
					window.deleted.push(...args.ids);
					// One refused item must survive the refresh, with its error visible.
					answers.recordings_list = answers.recordings_list.filter(
						(row) => row.id === '0',
					);
					emit('recordings-changed', null);
					return ['The last recording is busy.'];
				}
				if (name === 'recording_correct') {
					if (window.refuseEdit)
						throw 'The recording changed. Copy your draft.';
					const row = answers.recordings_list.find(
						(item) => item.id === args.id,
					);
					if (!row || row.text !== args.base)
						throw new Error('Stale transcript');
					row.text = args.text;
					return null;
				}
				if (name === 'recordings_list') {
					const blocked = window.recoveryRead;
					if (blocked) await blocked;
					window.recoveryRead = null;
					return structuredClone({
						rows: blocked ? [] : answers.recordings_list,
						unsaved: answers.unsaved_list,
						error: blocked ? 'Could not read saved recordings.' : null,
					});
				}
				if (name === 'plugin:event|listen')
					listeners.set(args.event, callbacks[args.handler]);
				if (name === 'shortcut_practice') {
					window.armed = args.token;
					window.shortcut = (result, token = args.token) =>
						emit('shortcut-review', { token, result });
				}
				if (name === 'paste_ask') {
					answers.needs_list = [];
					window.dispatchEvent(new Event('focus'));
				}
				if (name === 'plugin:epicenter-recorder|open_meter')
					return new Promise((resolve) => {
						window.openMeter = resolve;
					});
				if (name === 'plugin:epicenter-recorder|close_meter')
					window.closedMeter = args.id;
				if (name === 'microphone_request') answers.microphone_pending = false;
				if (name === 'microphone_practice') {
					listen(String(++take));
					return new Promise((resolve, reject) => {
						window.finishTranscription = () => {
							if (take === 1) reject('No speech detected.');
							else if (take === 2) reject('Missing server key.');
							else resolve({ text: 'My own first sentence.', warning: null });
						};
					});
				}
				if (name === 'microphone_press') {
					if (args.press.kind === 'stop' && args.press.id === 'outside') {
						emit('microphone', { kind: 'idle' });
						return { recording: false, id: args.press.id };
					}
					if (args.press.kind !== 'stop' || args.press.id !== String(take))
						throw 'Wrong recording';
					emit('microphone', { kind: 'idle' });
					answers.recordings_list.push({
						id: 'other' + take,
						at: Date.now(),
						audio: true,
						note,
						text: 'Unrelated words.',
					});
					emit('recordings-changed', null);
					if (take < 3) window.finishTranscription();
					return { recording: false, id: args.press.id };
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
					if (setup && args.change['output.paste'])
						answers.needs_list = [{ need: 'accessibility' }];
					answers.settings_read = { ...answers.settings_read, ...args.change };
					return answers.settings_read;
				}
				if (name === 'plugin:epicenter-transcription|reveal_model')
					throw { name: 'RevealFailed', message: 'Model folder is missing.' };
				if (name === 'plugin:epicenter-transcription|download_model') {
					if (setup && !window.retried) {
						window.retried = true;
						throw 'Download interrupted';
					}
					if (setup) answers.needs_list = [];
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
	await page.goto('https://app.test/');
	const start = page.getByRole('button', {
		name: 'Start recording',
		exact: true,
	});
	const stop = page.getByRole('button', { name: /^Stop\b/ });
	await page.getByText(/Unified .*730 MB/).waitFor();
	const upgrade = page.getByRole('button', {
		name: 'Where are my Whispering 7 files?',
	});
	await page.waitForFunction(() => window.calls.includes('files_legacy'));
	assert.equal(await upgrade.count(), 0);
	for (const [folder, label] of [
		['legacyRecordings', 'Open previous recordings folder'],
		['legacyFiles', 'Open Whispering 7 folder'],
	]) {
		await page.evaluate((value) => {
			sessionStorage.legacy = value;
		}, folder);
		await page.reload();
		await upgrade.click();
		await page
			.getByRole('heading', { name: 'Your Whispering 7 files' })
			.waitFor();
		assert.equal(await page.evaluate(() => window.revealed), undefined);
		await page.getByRole('button', { name: label }).click();
		assert.equal(await page.evaluate(() => window.revealed), folder);
		await page.getByRole('button', { name: 'Back to setup' }).click();
		await upgrade.waitFor();
		assert.ok(
			await page.evaluate(() => !window.calls.includes('microphone_request')),
		);
	}
	await page.evaluate(() => {
		delete sessionStorage.legacy;
	});
	await page.reload();
	await page.getByText(/Unified .*730 MB/).waitFor();
	assert.equal(await start.count(), 0);
	await page.getByRole('button', { name: 'Skip setup' }).click();
	await page.getByText('Record audio only').waitFor();
	await page
		.getByRole('link', { name: 'Set up dictation', exact: true })
		.click();
	await page.getByText(/Unified .*730 MB/).waitFor();
	assert.ok(
		await page.evaluate(() => !window.calls.includes('microphone_request')),
	);
	await page.getByRole('button', { name: 'Get started' }).click();
	const button = (name) => page.getByRole('button', { name, exact: true });
	await page
		.getByRole('heading', { name: 'Allow microphone access' })
		.waitFor();
	assert.ok(
		await page.evaluate(() => !window.calls.includes('microphone_request')),
	);
	await button('Continue').click();
	await page.getByRole('heading', { name: 'Preparing your model' }).waitFor();
	await page.getByText('Download interrupted').waitFor();
	await page.evaluate(() => window.startOutside());
	await stop.waitFor();
	assert.ok(await button('Skip setup').isDisabled());
	await stop.click();
	await stop.waitFor({ state: 'hidden' });
	assert.ok(await button('Skip setup').isEnabled());
	await page.getByRole('button', { name: /Try again/ }).click();
	await page.getByRole('progressbar').waitFor();
	assert.ok(
		await page.evaluate(
			() =>
				window.calls.includes('microphone_request') &&
				!window.calls.includes('microphone_practice'),
		),
	);
	await page.evaluate(() => window.finishDownload());
	for (const problem of ['No speech detected.', 'Missing server key.']) {
		assert.equal(await page.getByText(/Remind me/).count(), 0);
		await start.click();
		await page.getByText(/Remind me/).waitFor();
		assert.ok(
			await page.getByRole('button', { name: 'Skip setup' }).isDisabled(),
		);
		await stop.click();
		await page.getByText(problem).waitFor();
		await button('Continue without practice').click();
		await button('Back').click();
	}
	await start.click();
	await stop.click();
	await page.getByText(/Preparing your words/).waitFor();
	assert.equal(await page.getByText(/Click Start recording/).count(), 0);
	await page.evaluate(() => window.finishTranscription());
	await page.getByRole('heading', { name: 'Here are your words' }).waitFor();
	const field = page.getByLabel('Practice transcript');
	assert.equal(await field.inputValue(), 'My own first sentence.');
	assert.deepEqual(await page.evaluate(() => window.writes), []);
	await field.fill('Edited words.');
	await page.getByRole('button', { name: 'Copy', exact: true }).click();
	assert.deepEqual(await page.evaluate(() => window.writes), ['Edited words.']);
	await page.getByRole('button', { name: 'Copied', exact: true }).waitFor();
	await field.fill('One more edit.');
	await page.getByRole('button', { name: 'Copy', exact: true }).waitFor();
	await button('Continue').click();
	await page.getByText('Type anywhere').waitFor();
	await button('Maybe later').click();
	await page.waitForFunction(() => !!window.armed);
	await button('Back').click();
	await page.waitForFunction(() => window.armed === null);
	await button('Enable automatic paste').click();
	await button('Open Accessibility Settings').click();
	await page.waitForFunction(() => !!window.armed);
	await page.evaluate(() =>
		window.shortcut({ Ok: { text: 'Unrelated' } }, 'stale'),
	);
	await page.getByText('Try your shortcut').waitFor();
	await page.evaluate(() => window.shortcut({ Err: 'Please retry.' }));
	await page.getByText('Please retry.').waitFor();
	await button('Try again').click();
	await page.getByText('Try your shortcut').waitFor();
	await page.evaluate(() => window.shortcut(null));
	await page.getByText('Preparing your words…').waitFor();
	await page.evaluate(() =>
		window.shortcut({ Ok: { text: 'Shortcut words.', warning: null } }),
	);
	await page.getByText('Shortcut words.').waitFor();
	assert.deepEqual(await page.evaluate(() => window.writes), ['Edited words.']);
	await button('Continue').click();
	await button('Open Whispering').click();
	await page.getByText(/and start talking/).waitFor();
	await page.getByText('Works in any app. Press again to stop.').waitFor();
	const delivery = page.locator('a[href="/settings#output"]');
	await page.getByRole('link', { name: 'Auto paste on' }).waitFor();
	assert.equal(await delivery.innerText(), 'Auto paste on');
	const mic = page.getByRole('combobox', { name: 'Microphone' });
	assert.equal(await mic.getAttribute('data-variant'), 'ghost');
	await mic.focus();
	await mic.press('Enter');
	await page.getByRole('listbox').waitFor();
	await page.keyboard.press('Escape');
	await page.getByRole('listbox').waitFor({ state: 'hidden' });
	await page.goto('https://app.test/?clipboard');
	await page.getByText('Click again to stop.', { exact: true }).waitFor();
	assert.equal(await delivery.innerText(), 'Clipboard only');
	// An unsaved event retires the previous transcript immediately.
	const latest = page.getByRole('region', { name: 'Latest' });
	await latest.getByText('Open transcript').waitFor();
	await page.evaluate(() => window.failSave());
	await latest.getByText('Open transcript').waitFor({ state: 'hidden' });
	await page.evaluate(() => window.failRecoveryRead());
	await page.getByText(/Could not read saved recordings/).waitFor();
	assert.equal(await latest.count(), 0);
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	await latest.getByText('Checked transcript').waitFor();
	const recover = page.getByRole('link', { name: /Review in History/ });
	await recover.waitFor();
	assert.equal(await latest.getByText('Open transcript').count(), 0);
	await button('Copy').click();
	assert.deepEqual(await page.evaluate(() => window.writes), [
		'Checked transcript',
	]);
	await recover.click();
	await page.getByText('New unsaved words').waitFor();
	assert.equal(await page.getByText('Open transcript').count(), 0);
	await page.goto('https://app.test/?blocked');
	await page.getByText('Set up paste').waitFor();
	assert.equal(await delivery.innerText(), 'Set up paste');
	await delivery.click();
	await page.waitForURL('**/settings#output');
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
	// No saved action can copy old A while a snapshot is pending or failed.
	await page.goto('https://app.test/recordings?id=a');
	await reader.getByText('Open transcript').waitFor();
	await page.evaluate(() => window.failSave());
	await reader.waitFor({ state: 'hidden' });
	await page.keyboard.press('ControlOrMeta+c');
	await page.evaluate(() => window.failRecoveryRead());
	await page.getByText(/Could not read saved recordings/).waitFor();
	assert.equal(await page.getByText('Open transcript').count(), 0);
	await page.keyboard.press('ControlOrMeta+c');
	assert.deepEqual(await page.evaluate(() => window.writes), []);
	await button('Try again').click();
	const unsaved = page.getByRole('region', { name: 'Unsaved transcripts' });
	await unsaved.getByText('New unsaved words').waitFor();
	await page.getByText('Checked transcript', { exact: true }).click();
	await reader.getByText('Checked transcript').waitFor();
	const recoverCopy = unsaved.getByRole('button', {
		name: 'Copy',
		exact: true,
	});
	await recoverCopy.focus();
	await page.keyboard.press('Control+c');
	await page.keyboard.press('Meta+c');
	assert.deepEqual(await page.evaluate(() => window.writes), []);
	await page.keyboard.press('Enter');
	await page.waitForFunction(() => window.writes.length === 1);
	assert.deepEqual(await page.evaluate(() => window.writes), [
		'New unsaved words',
	]);

	await page.goto('https://app.test/recordings?id=a');
	await reader.getByText('Open transcript').waitFor();
	await reader.getByRole('button', { name: 'Recording actions' }).click();
	const reveal = page
		.getByRole('menu', { name: 'Recording actions' })
		.getByRole('menuitem', { name: /^Show in (Finder|folder)$/ });
	await reveal.click();
	await reveal.waitFor({ state: 'hidden' });
	assert.deepEqual(await page.evaluate(() => window.revealed), {
		id: 'a',
	});
	await reader.getByRole('button', { name: 'Edit transcript' }).click();
	const editor = page.getByRole('dialog', { name: 'Edit transcript' });
	await editor.getByRole('textbox').fill('Corrected transcript');
	await page.evaluate(() => (window.refuseEdit = true));
	await editor.getByRole('button', { name: 'Save transcript' }).click();
	await editor.getByText('The recording changed. Copy your draft.').waitFor();
	assert.equal(
		await editor.getByRole('textbox').inputValue(),
		'Corrected transcript',
	);
	await page.evaluate(() => (window.refuseEdit = false));
	await editor.getByRole('button', { name: 'Save transcript' }).click();
	await reader.getByText('Corrected transcript').waitFor();
	assert.deepEqual(await page.evaluate(() => window.writes), []);
	await page.goto('https://app.test/recordings?id=a');
	await reader.getByText('Open transcript').waitFor();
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
	const palette = page.getByRole('dialog', { name: 'Command palette' });
	for (const name of [
		/Play open recording/,
		/Transcribe open recording again/,
		/Show in (Finder|folder)/,
		/Delete open recording/,
		/Copy selection/,
		/Copy latest/,
	]) {
		await palette.getByRole('option', { name }).waitFor();
	}
	assert.equal(
		await palette
			.getByRole('option', { name: /Save selection|Save text|Send a copy/ })
			.count(),
		0,
	);
	await palette.getByRole('option', { name: /Copy selection/ }).click();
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
	await palette.getByRole('option', { name: copy }).click();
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
	await palette.getByRole('option', { name: /Copy selection/ }).click();
	assert.deepEqual(await page.evaluate(() => window.writes), [
		'save this part',
		'save this part',
	]);
	await reader.getByRole('button', { name: 'Recording actions' }).click();
	await page.getByText('Transcribe again…', { exact: true }).click();
	await page.getByText('Transcribe this recording again?').waitFor();
	assert.ok(
		await page.evaluate(() => !window.calls.includes('recordings_transcribe')),
	);

	await page.goto('https://app.test/recordings?kept');
	await page.getByText('Checked transcript', { exact: true }).waitFor();
	assert.equal(await page.getByText(/Saved text|Send a copy/i).count(), 0);
	const search = page.getByRole('searchbox');
	await search.fill('checked');
	await page.evaluate(() => window.emit('recordings-changed', null));
	await page.evaluate(
		() =>
			new Promise((resolve) =>
				requestAnimationFrame(() => requestAnimationFrame(resolve)),
			),
	);
	assert.ok(await search.evaluate((el) => document.activeElement === el));
	assert.equal(await search.inputValue(), 'checked');
	await page
		.getByText('Open transcript', { exact: true })
		.waitFor({ state: 'hidden' });
	await page.getByText('Checked transcript', { exact: true }).waitFor();
	await page.getByRole('button', { name: 'Open Whispering folder' }).click();
	assert.equal(await page.evaluate(() => window.revealed), 'current');
	assert.deepEqual(await legacyCalls(), []);

	// Only the first page is rendered, but the action belongs to the whole day.
	await page.goto('https://app.test/recordings?long-day');
	await page.getByText('Take 104', { exact: true }).waitFor();
	assert.equal(await page.getByText('Take 0', { exact: true }).count(), 0);
	await page.getByRole('button', { name: /select recordings/i }).click();
	await page.getByText('Take 103', { exact: true }).click();
	await page.getByText('Take 102', { exact: true }).click();
	await page.getByText('Take 104', { exact: true }).click();
	await page
		.getByRole('button', { name: 'Transcribe again', exact: true })
		.click();
	await page
		.getByRole('alertdialog')
		.getByRole('button', { name: 'Transcribe again' })
		.click();
	await page.getByText('No audio for this take.').waitFor();
	assert.deepEqual(await page.evaluate(() => window.queued), [
		'104',
		'103',
		'102',
	]);
	const queueCalls = await page.evaluate(() =>
		window.calls.slice(window.calls.indexOf('recordings_transcribe')),
	);
	assert.equal(
		queueCalls.filter((call) => call === 'recordings_transcribe').length,
		1,
	);
	assert.ok(
		queueCalls.filter((call) => call === 'recordings_list').length <= 2,
	);
	await page.getByRole('button', { name: 'Done', exact: true }).click();
	await page.getByRole('button', { name: /^Actions for / }).click();
	await page.getByRole('menuitem', { name: /Delete 105 recordings/ }).click();
	await page
		.getByRole('alertdialog')
		.getByRole('button', { name: 'Delete' })
		.click();
	await page.getByText('The last recording is busy.').waitFor();
	await page.getByText('Take 0', { exact: true }).waitFor();
	const calls = await page.evaluate(() =>
		window.calls.slice(window.calls.indexOf('recordings_delete')),
	);
	assert.equal(calls.filter((name) => name === 'recordings_delete').length, 1);
	// At most one refresh for the worker event and one for settlement.
	for (const name of ['recordings_list', 'settings_read', 'needs_list']) {
		assert.ok(calls.filter((call) => call === name).length <= 2, name);
	}
	assert.deepEqual(
		await page.evaluate(() => window.deleted),
		Array.from({ length: 105 }, (_, index) => String(104 - index)),
	);

	// Stop before the native open answers: close the late meter, not a newer one.
	await page.goto('https://app.test/settings#microphone');
	await page.getByRole('button', { name: 'Test', exact: true }).click();
	await page.waitForFunction(() => !!window.openMeter);
	await page.getByRole('button', { name: 'Stop', exact: true }).click();
	await page.evaluate(() => window.openMeter('late'));
	await page.waitForFunction(() => window.closedMeter === 'late');

	await page.goto('https://app.test/settings#storage');
	const jump = page.getByRole('combobox', { name: 'Jump to section' });
	await jump.waitFor();
	await page.getByText('42', { exact: true }).waitFor();
	assert.ok(
		await page.evaluate(() => !window.calls.includes('recordings_list')),
	);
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
	await page
		.getByRole('button', { name: 'Show in Finder', exact: true })
		.first()
		.click();
	await page.getByText('Model folder is missing.').waitFor();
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
	for (const name of ['cancel', 'toggle']) {
		const trigger = page.locator('#shortcut-' + name);
		const edit = page.getByRole('dialog', { name: 'Edit shortcut' });
		const original = await trigger.innerText();
		await trigger.click();
		await edit.waitFor();
		await page.keyboard.press('Escape');
		await edit.waitFor({ state: 'hidden' });
		assert.equal(await trigger.innerText(), original);
		await trigger.click();
		await edit.waitFor();
		await page.keyboard.press('Control+Shift+j');
		await trigger.getByText(/J/).waitFor();
		await trigger.click();
		if (name === 'cancel')
			await edit.getByRole('button', { name: 'Clear' }).click();
		else {
			await edit.waitFor();
			await page.keyboard.press('Backspace');
		}
		await trigger.getByText('Set a shortcut').waitFor();
		await trigger.click();
		await edit.getByRole('button', { name: 'Reset' }).click();
		await trigger.getByText(original, { exact: true }).waitFor();
		await edit.waitFor({ state: 'hidden' });
	}
	await page.getByRole('textbox', { name: 'Dictionary' }).fill('Epicenter');
	await page.waitForFunction(() => window.calls.includes('text_file_write'));
	await page.keyboard.press('ControlOrMeta+k');
	await palette.getByRole('option', { name: /Copy latest/ }).click();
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
			.locator(capability === 'data' ? '#dictionary' : '#dictation')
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
	await choose('preferences-source', 'Your Epicenter');
	const address = page.getByLabel('Epicenter address');
	await address.waitFor();
	const connect = page
		.locator('section')
		.filter({ has: address })
		.last()
		.getByRole('button', { name: 'Connect', exact: true });
	assert.ok(await connect.isDisabled());
	await address.fill('https://home.example.com');
	assert.ok(await connect.isEnabled());
	await choose('preferences-source', 'None');
	await page.getByLabel('Epicenter address').waitFor({ state: 'hidden' });
	await choose('cleanup-provider', 'Off');
	await page.getByLabel('Cleanup instructions').waitFor({ state: 'hidden' });

	// Restart after a first recording with audio but no completed note.
	await page.evaluate(() => {
		sessionStorage.interrupted = 'yes';
	});
	await page.goto('https://app.test/');
	const recovered = page.getByRole('region', { name: 'Latest' });
	await recovered.getByText('No transcript', { exact: true }).first().waitFor();
	await recovered.getByText('No transcript', { exact: true }).first().click();
	const transcribe = reader.getByRole('button', {
		name: 'Transcribe',
		exact: true,
	});
	await transcribe.waitFor();
	assert.deepEqual(await page.evaluate(() => window.writes), []);
	assert.ok(
		await page.evaluate(() => !window.calls.includes('recordings_transcribe')),
	);
	await transcribe.click();
	await page.waitForFunction(() =>
		window.calls.includes('recordings_transcribe'),
	);
	assert.equal(
		await page.evaluate(
			() =>
				window.calls.filter((name) => name === 'recordings_transcribe').length,
		),
		1,
	);
	await page.evaluate(() => {
		delete sessionStorage.interrupted;
	});

	await page.goto('https://app.test/recordings?id=a&notCopied');
	await reader.getByText('Open transcript').waitFor();
	await reader.getByText(/Clipboard changed or unavailable/).waitFor();
	await reader.getByRole('button', { name: 'Copy', exact: true }).click();
	assert.deepEqual(await page.evaluate(() => window.writes), [
		'Open transcript',
	]);

	// The native pill is 256 × 40. Keep long reasons in the reader.
	await page.setViewportSize({ width: 256, height: 40 });
	await page.goto('https://app.test/pill');
	await page.waitForFunction(() => window.calls.includes('pill_show'));
	for (const [status, label, reason] of [
		['copied', 'Copied to clipboard', 'You switched apps. Press ⌘V to paste.'],
		['transcribed', 'Saved to History', 'Open History to copy.'],
	]) {
		await page.evaluate(
			(note) =>
				window.emit('recordings-changed', {
					id: 'fallback-' + note.status,
					note,
				}),
			{ status, durationMs: 1, reason },
		);
		await page.getByText(label).waitFor();
		await page.getByText(reason).waitFor();
		await page.locator('[role=status] .text-success').waitFor();
		assert.ok(
			await page
				.locator('[role=status] .truncate')
				.evaluateAll(
					(lines) =>
						lines.length === 2 &&
						lines.every((line) => line.scrollWidth <= line.clientWidth),
				),
			reason,
		);
	}
	const note = {
		status: 'failed',
		durationMs: 1,
		problem: 'NotCopied',
		reason: 'Clipboard changed or unavailable. Copy this text from History.',
	};
	await page.evaluate(
		(note) => window.emit('recordings-changed', { id: 'p', note }),
		note,
	);
	await page.locator('[role=status] .text-destructive').waitFor();
	await page.getByText('Saved to History').waitFor();
	await page.getByText('Open History to copy.').waitFor();
	assert.ok(
		await page
			.locator('[role=status] .truncate')
			.evaluateAll(
				(lines) =>
					lines.length === 2 &&
					lines.every((line) => line.scrollWidth <= line.clientWidth),
			),
	);
	await page.evaluate(
		(note) =>
			window.emit('recordings-changed', { id: 'q', note, unsaved: true }),
		note,
	);
	await page.getByText('Unsaved · Open History').waitFor();
	assert.equal(await page.getByText('Saved to History').count(), 0);
} finally {
	await browser.close();
}
