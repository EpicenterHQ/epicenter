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
			settings_read: {
				'preferences.source': 'home',
				'cleanup.provider': 'server',
			},
			needs_list: [],
			microphone_read: { kind: 'idle' },
			'plugin:event|listen': 1,
		};
		window.isTauri = true;
		window.__TAURI_INTERNALS__ = {
			invoke: async (name, args) => {
				window.calls.push(name);
				const accountId = localStorage.getItem('account');
				if (accountId) {
					if (name === 'settings_read')
						return { 'preferences.source': localStorage.source ?? 'epicenter' };
					if (name === 'settings_update') {
						localStorage.source = args.change['preferences.source'];
						return { 'preferences.source': localStorage.source };
					}
					if (name === 'epicenter_connect') {
						window.flow = {
							state: 'pending',
							capability: args.capability,
							verificationUri: 'https://app.test/device',
							userCode: 'APPROVE',
						};
						return window.flow;
					}
					if (name === 'epicenter_cancel') window.flow = null;
					if (name === 'epicenter_disconnect') {
						window.disconnected = args.capability;
						localStorage.revoked = '1';
						return { serverRevoked: true };
					}
					if (name === 'epicenter_status')
						return {
							flow: window.flow,
							metadata: {
								accountId,
								label: accountId,
								data: { state: localStorage.revoked ? 'revoked' : 'active' },
							},
						};
					const prefs = {
						accountId,
						dictionary: localStorage.getItem(accountId),
						cleanupPrompt: null,
					};
					if (name === 'cloud_prefs_snapshot')
						return localStorage.noCache ? null : prefs;
					if (name === 'cloud_prefs_refresh') {
						delete localStorage.noCache;
						return prefs;
					}
					if (name === 'cloud_prefs_save') {
						window.submitted = args;
						if (args.base !== prefs.dictionary) {
							return { outcome: 'conflict', current: prefs.dictionary, prefs };
						}
						await new Promise((resolve) => {
							window.finishSave = resolve;
						});
						localStorage.setItem(accountId, args.next);
						return {
							outcome: 'saved',
							prefs: { ...prefs, dictionary: args.next },
						};
					}
				}
				if (name === 'home_snapshot')
					return JSON.parse(localStorage.getItem('snapshot'));
				if (name === 'home_update') {
					const updated = args.address && {
						home: args.address,
						dictionary: window.changed ? 'New spelling' : 'First spelling',
						cleanupPrompt: null,
					};
					if (args.save) {
						window.submitted = args.save;
						const saved = JSON.parse(localStorage.snapshot);
						await new Promise((resolve) => {
							window.finishSave = resolve;
						});
						Object.assign(updated, saved, { [args.save.key]: args.save.next });
					}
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
	await page.goto('https://app.test/settings#dictionary');
	await page.getByLabel('Epicenter address').fill('https://home.example');
	await page
		.locator('#dictionary')
		.getByRole('button', { name: 'Connect', exact: true })
		.click();
	const dictionary = page.getByRole('textbox', {
		name: 'Shared dictionary',
		exact: true,
	});
	await page.evaluate(() => {
		localStorage.setItem(
			'dictionary-draft:https://home.example',
			JSON.stringify({
				original: {
					home: 'https://home.example',
					revision: 'old',
					text: 'First spelling',
				},
				text: 'Unsent',
			}),
		);
	});
	await page.reload();
	assert.equal(await dictionary.inputValue(), 'Unsent');
	await page.evaluate(() => (window.changed = true));
	await page.getByRole('button', { name: 'Refresh', exact: true }).click();
	await page.getByText('Replace with my draft').waitFor();
	assert.equal(await dictionary.inputValue(), 'Unsent');
	await dictionary.fill('Reviewed');
	await page.getByText('Replace with my draft').click();
	await page.waitForFunction(() => !!window.finishSave);
	assert.deepEqual(await page.evaluate(() => window.submitted), {
		key: 'dictionary',
		base: 'New spelling',
		next: 'Reviewed',
	});
	await dictionary.fill('Later words');
	await page.evaluate(() => window.finishSave());
	await page.getByText('Saved to Your Epicenter').waitFor();
	await page.reload();
	assert.equal(await dictionary.inputValue(), 'Later words');
	await page.getByText('Discard draft').click();
	assert.equal(await dictionary.inputValue(), 'Reviewed');

	const personalPrompt = page.getByRole('textbox', {
		name: 'Shared cleanup prompt',
		exact: true,
	});
	await personalPrompt.fill('Keep names.');
	await page.evaluate(() => {
		window.finishSave = null;
	});
	await page.getByRole('button', { name: 'Save prompt' }).click();
	await page.waitForFunction(() => !!window.finishSave);
	assert.deepEqual(await page.evaluate(() => window.submitted), {
		key: 'cleanupPrompt',
		base: null,
		next: 'Keep names.',
	});
	await page.evaluate(() => window.finishSave());
	await page.getByRole('button', { name: 'Use built-in default' }).waitFor();
	await page.reload();
	assert.equal(await personalPrompt.inputValue(), 'Keep names.');
	await page.getByText(/Using instructions from Your Epicenter/).waitFor();
	assert.equal(
		await page
			.getByRole('textbox', { name: 'Cleanup instructions', exact: true })
			.inputValue(),
		'Keep names.',
	);
	assert.equal(await dictionary.inputValue(), 'Reviewed');

	// Cloud drafts belong to one account. A missing cache does not prove
	// that the remote dictionary is absent.
	await page.evaluate(() => {
		localStorage.account = 'alice';
		localStorage.noCache = '1';
	});
	await page.reload();
	const shared = page.getByRole('textbox', {
		name: 'Shared dictionary',
		exact: true,
	});
	const refresh = page.getByRole('button', { name: 'Refresh', exact: true });
	const save = page.getByRole('button', {
		name: 'Save dictionary',
		exact: true,
	});
	await shared.fill('Alice draft');
	const prompt = page.getByRole('textbox', {
		name: 'Shared cleanup prompt',
		exact: true,
	});
	await prompt.fill('Keep the original wording.');
	assert.equal(await save.isDisabled(), true);
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	await page.getByText('Refresh to load', { exact: false }).waitFor();
	assert.equal(
		await page.evaluate(() => window.calls.includes('cloud_prefs_refresh')),
		false,
	);
	await refresh.click();
	await page.waitForFunction(() => !localStorage.noCache);
	await page.getByRole('button', { name: 'Connect', exact: true }).click();
	await page.getByText('APPROVE', { exact: true }).waitFor();
	assert.equal(
		await page.evaluate(() => window.flow.capability),
		'intelligence',
	);
	const disconnect = page.getByRole('button', {
		name: 'Disconnect',
		exact: true,
	});
	assert.equal(await disconnect.isDisabled(), true);
	await page.getByRole('button', { name: 'Cancel', exact: true }).click();
	await disconnect.click();
	await page.waitForFunction(() => window.disconnected === 'data');
	await page.reload();
	await page.getByRole('button', { name: 'Connect Epicenter' }).click();
	await page.getByText('APPROVE', { exact: true }).waitFor();
	assert.equal(await page.evaluate(() => window.flow.capability), null);
	await page.getByRole('button', { name: 'Cancel', exact: true }).click();
	assert.equal(await shared.count(), 0);
	await page.evaluate(() => {
		delete localStorage.revoked;
		localStorage.account = 'bob';
		localStorage.bob = 'Bob spelling';
		localStorage.source = 'off';
	});
	await page.reload();
	await page.waitForFunction(() =>
		window.calls.includes('cloud_prefs_snapshot'),
	);
	assert.equal(await shared.inputValue(), 'Bob spelling');
	assert.equal(await prompt.inputValue(), '');
	// A grant lets the person see Cloud, but only an explicit choice uses it.
	await page.getByText(/Cloud connected, but only/).waitFor();
	assert.equal(await page.evaluate(() => localStorage.source), 'off');
	await page.locator('#preferences-source').click();
	await page.getByRole('option', { name: 'Epicenter Cloud' }).click();
	await page.waitForFunction(() => localStorage.source === 'epicenter');
	await page.waitForFunction(() =>
		window.calls.includes('cloud_prefs_refresh'),
	);
	await page.getByText(/Whispering uses the last saved copy/).waitFor();
	assert.equal(await shared.inputValue(), 'Bob spelling');
	await shared.fill('Bob draft');
	await page.getByText(/Not shared yet/).waitFor();
	await page.evaluate(() => {
		localStorage.account = 'alice';
		localStorage.alice = 'New spelling';
	});
	await page.reload();
	await page
		.getByText('Shared dictionary changed on another device.')
		.waitFor();
	assert.equal(await shared.inputValue(), 'Alice draft');
	assert.equal(await prompt.inputValue(), 'Keep the original wording.');
	await page.getByText('Replace with my draft').click();
	await page.waitForFunction(() => !!window.finishSave);
	assert.deepEqual(await page.evaluate(() => window.submitted), {
		expectedAccountId: 'alice',
		key: 'dictionary',
		base: 'New spelling',
		next: 'Alice draft',
	});
	assert.equal(await refresh.isDisabled(), true);
	await shared.fill('Still typing');
	await page.evaluate(() => window.finishSave());
	await page.getByText('Saved to Epicenter Cloud', { exact: true }).waitFor();
	await page.reload();
	await save.waitFor();
	assert.equal(await shared.inputValue(), 'Still typing');
	await page.evaluate(() => {
		localStorage.account = 'bob';
	});
	await page.reload();
	assert.equal(await shared.inputValue(), 'Bob draft');
	await shared.fill('');
	await page.evaluate(() => {
		delete localStorage.bob;
	});
	await refresh.click();
	await page
		.getByText('Shared dictionary changed on another device.')
		.waitFor();
	assert.equal(await shared.inputValue(), '');

	// A stale clear must not silently delete another writer's newer version.
	await page.getByText('Discard my draft').click();
	await page.evaluate(() => {
		localStorage.bob = 'Original';
	});
	await refresh.click();
	const clear = page.getByRole('button', { name: 'Clear shared dictionary' });
	await clear.waitFor();
	await page.evaluate(() => {
		localStorage.bob = 'Updated elsewhere';
	});
	await clear.click();
	await page.getByText('Delete the latest version').waitFor();
	await page.reload();
	await page.getByText('Delete the latest version').waitFor();
	assert.equal(
		await page.getByLabel('Latest version in Epicenter Cloud').inputValue(),
		'Updated elsewhere',
	);
	await page.getByText('Discard my draft').click();
	assert.equal(await shared.inputValue(), 'Updated elsewhere');

	// A confirmed write whose acknowledgment was lost needs no second write.
	await shared.fill('Already saved');
	await page.evaluate(() => {
		localStorage.bob = 'Already saved';
	});
	await refresh.click();
	await page.getByRole('button', { name: 'Clear shared dictionary' }).waitFor();
	await page.reload();
	await clear.waitFor();
	assert.equal(await shared.inputValue(), 'Already saved');
	assert.equal(
		await page.evaluate(() => window.calls.includes('cloud_prefs_save')),
		false,
	);
} finally {
	await browser.close();
}
