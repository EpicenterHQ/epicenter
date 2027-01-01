// From apps/whispering, run bun --install=fallback checks/recordings.browser.mjs.
// Build the browser operations without the UI. Chromium's disposable context owns every OPFS file.
import assert from 'node:assert/strict';

import { svelte } from '@sveltejs/vite-plugin-svelte';
import { chromium } from 'playwright-core@1.65.2';
import { build } from 'vite';

const { output } = await build({
	configFile: false,
	plugins: [svelte({ configFile: false })],
	resolve: { dedupe: ['@emnapi/core', '@emnapi/runtime'] },
	publicDir: false,
	build: {
		write: false,
		rolldownOptions: {
			input: {
				library: `${import.meta.dir}/../src/lib/library.browser.ts`,
				recordings: `${import.meta.dir}/../src/lib/recordings.browser.ts`,
				transcription: `${import.meta.dir}/../src/lib/transcription.browser.svelte.ts`,
			},
			preserveEntrySignatures: 'strict',
		},
	},
});
const entry = (name) =>
	'/' + output.find((asset) => asset.isEntry && asset.name === name).fileName;
const browser = await chromium.launch({
	executablePath: process.env.CHROME_EXECUTABLE,
});
try {
	const page = await browser.newPage();
	page.on('pageerror', console.error);
	await page.context().route('**/*', (route) => {
		const url = new URL(route.request().url());
		if (url.origin !== 'https://library.test') return route.abort();
		if (url.pathname === '/confirmed')
			return route.fulfill({ json: { text: 'Server answer' } });
		if (url.pathname === '/') {
			return route.fulfill({
				contentType: 'text/html',
				headers: {
					'Cross-Origin-Opener-Policy': 'same-origin',
					'Cross-Origin-Embedder-Policy': 'require-corp',
				},
				body: '<!DOCTYPE html>',
			});
		}
		const asset = output.find(
			(file) => file.fileName === url.pathname.slice(1),
		);
		if (!asset) return route.abort();
		return route.fulfill({
			headers: { 'Cross-Origin-Embedder-Policy': 'require-corp' },
			contentType: asset.fileName.endsWith('.js')
				? 'text/javascript'
				: 'application/wasm',
			body: asset.code ?? Buffer.from(asset.source),
		});
	});
	await page.goto('https://library.test');

	const sample = {
		id: 'take-1',
		recordedAt: '2026-10-30T22:41:05.123Z',
		durationMs: 4321,
		transcript: "It's Friday.",
		originalTranscript: null,
	};
	const open = () =>
		page.evaluate(async (path) => {
			const { openRecordings } = await import(path);
			const first = openRecordings();
			const second = openRecordings();
			window.library = await first;
			if (window.library !== (await second)) throw new Error('Opened twice');
			const root = await navigator.storage.getDirectory();
			window.files = await root.getDirectoryHandle('recordings');
			return window.library.list();
		}, entry('library'));

	// A failed open must not poison this page's next attempt.
	await page.evaluate(async () => {
		const root = await navigator.storage.getDirectory();
		await root.getFileHandle('recordings', { create: true });
	});
	await assert.rejects(open(), /TypeMismatchError|not of the type/i);
	await page.evaluate(async () => {
		const root = await navigator.storage.getDirectory();
		await root.removeEntry('recordings');
	});
	assert.deepEqual(await open(), []);
	await page.evaluate(async (sample) => {
		await window.library.save(sample, new Blob(['first']));
		await window.library.correct(sample.id, sample.transcript, 'Friday!');
		await window.library.correct(sample.id, 'Friday!', 'Friday.');
	}, sample);
	await assert.rejects(
		page.evaluate(
			(sample) => window.library.save(sample, new Blob(['replacement'])),
			sample,
		),
		/already exists/,
	);

	await assert.rejects(
		page.evaluate(
			(sample) => window.library.correct(sample.id, sample.transcript, 'stale'),
			sample,
		),
		/changed or was deleted/,
	);

	// Seed both possible outcomes of a tab closing during save.
	const orphan = '2026-10-31T10-30-59-456Z-abc';
	await page.evaluate(async (id) => {
		await window.library.close();
		await window.files.getFileHandle('empty.webm', { create: true });
		const handle = await window.files.getFileHandle(`${id}.webm`, {
			create: true,
		});
		const stream = await handle.createWritable();
		await stream.write(new Blob(['second']));
		await stream.close();
	}, orphan);
	await page.reload();
	assert.deepEqual(await open(), [
		{ ...sample, transcript: 'Friday.', originalTranscript: sample.transcript },
		{
			id: orphan,
			recordedAt: '2026-10-31T10:30:59.456Z',
			durationMs: null,
			transcript: null,
			originalTranscript: null,
		},
	]);
	// Time wins over filename; equal timestamps break ties by ID. Queue reads
	// behind a save without awaiting it, as a second action in the tab can.
	assert.deepEqual(
		await page.evaluate(
			async ({ sample, orphan }) => {
				const db = window.library;
				const save = db.save(
					{ id: 'z', recordedAt: '2026-10-31T10:30:59.456Z', durationMs: 12 },
					new Blob(['third']),
				);
				const rows = db.list();
				await save;
				const latest = await db.latest();
				await db.correct(orphan, '', 'Earlier.');
				await db.correct('z', '', 'Newest.');
				const result = [
					(await rows).map(({ id }) => id),
					latest,
					await db.latest(),
					await db.get(sample.id),
					await db.get('missing'),
				];
				await db.remove('z');
				return result;
			},
			{ sample, orphan },
		),
		[
			[sample.id, orphan, 'z'],
			{ transcript: null },
			{ transcript: 'Newest.' },
			{ transcript: 'Friday.' },
			undefined,
		],
	);
	const audio = (id) =>
		page.evaluate(async (id) => {
			const blob = await window.library.audio(id);
			return [blob.type, await blob.text()];
		}, id);
	assert.deepEqual(await audio(sample.id), ['audio/webm', 'first']);
	assert.deepEqual(await audio(orphan), ['audio/webm', 'second']);

	// Changing the setting cannot redirect an approved upload. Changing the
	// transcript while reviewing the reply must still defeat the stale write.
	const edit = await page.evaluate(
		async ({ id, recordings, transcription }) => {
			const { upload } = await import(recordings);
			const { browserEndpoint } = await import(transcription);
			browserEndpoint.url = 'https://library.test/confirmed';
			const { error } = await upload(id, {
				async send(url) {
					browserEndpoint.url = 'https://library.test/changed';
					return url === 'https://library.test/confirmed';
				},
				async replace(text) {
					if (text !== 'Server answer') return false;
					await window.library.correct(id, 'Friday.', 'A newer edit.');
					return true;
				},
			});
			return [error?.message, await window.library.get(id)];
		},
		{
			id: sample.id,
			recordings: entry('recordings'),
			transcription: entry('transcription'),
		},
	);
	assert.deepEqual(edit, [
		'The recording changed or was deleted. Copy your draft before closing.',
		{ transcript: 'A newer edit.' },
	]);

	// Interrupt deletion just before and just after OPFS removes the audio.
	for (const id of [sample.id, orphan]) {
		await assert.rejects(
			page.evaluate(
				async ({ id, unlink }) => {
					const remove = FileSystemDirectoryHandle.prototype.removeEntry;
					FileSystemDirectoryHandle.prototype.removeEntry = async function (
						name,
					) {
						if (unlink) await remove.call(this, name);
						throw new Error('Interrupted deletion');
					};
					try {
						await window.library.remove(id);
					} finally {
						FileSystemDirectoryHandle.prototype.removeEntry = remove;
					}
				},
				{ id, unlink: id === orphan },
			),
			/Interrupted deletion/,
		);
	}
	await page.evaluate(() => window.library.close());
	assert.deepEqual(await open(), []);
	await page.evaluate(() => window.library.close());
	await page.reload();
	assert.deepEqual(await open(), []);
	await page.evaluate(() => window.library.close());
} finally {
	await browser.close();
}
