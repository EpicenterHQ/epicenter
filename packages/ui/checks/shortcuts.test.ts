import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	expect,
	test,
} from 'bun:test';

import { svelte } from '@sveltejs/vite-plugin-svelte';
import { type Browser, chromium, type Page } from 'playwright';
import { build } from 'vite';

let browser: Browser;
let script: string;
let page: Page;

beforeAll(async () => {
	const result = await build({
		plugins: [svelte()],
		logLevel: 'error',
		build: {
			lib: {
				entry: import.meta.dir + '/main.ts',
				formats: ['iife'],
				name: 'Shortcuts',
			},
			write: false,
		},
	});
	const bundle = Array.isArray(result) ? result[0] : result;
	if (!bundle || !('output' in bundle)) throw Error('Missing shortcut fixture');
	script = bundle.output[0].code;
	browser = await chromium.launch();
});

beforeEach(async () => {
	page = await browser.newPage();
	await page.addScriptTag({ content: script });
});

afterEach(() => page.close());
afterAll(() => browser?.close());

test('a hidden or already-bound button yields its key, a disabled button reserves it, and rows only hint', async () => {
	const local = page.getByRole('button', {
		name: /Local/,
		includeHidden: true,
	});
	await page.keyboard.press('p');
	expect(await page.locator('output').textContent()).toBe('local');
	await local.evaluate((el) => (el.style.display = 'none'));
	await page.keyboard.press('p');
	await local.evaluate((el) => (el.style.display = ''));
	await page.getByLabel('Disabled').check();
	await page.keyboard.press('p');
	expect(await page.locator('output').textContent()).toBe('local page');
	await page.getByLabel('Bound').check();
	await page.keyboard.press('p');
	await page.keyboard.press('r');
	expect(await page.locator('output').textContent()).toBe('local page page');
});

test('exclusive Reply moves its tools into its own scope and restores page shortcuts on exit', async () => {
	await page.keyboard.press('t');
	await page.getByLabel('Exclusive').check();
	await page.keyboard.press('p');
	await page.keyboard.press('t');
	await page.keyboard.press('i');
	await page.keyboard.press('a');
	expect(await page.locator('output').textContent()).toBe('tool tool apply');
	await page.getByLabel('Exclusive').uncheck();
	await page.keyboard.press('p');
	await page.keyboard.press('t');
	await page.keyboard.press('i');
	expect(await page.locator('textarea:focus').count()).toBe(1);
	expect(await page.locator('output').textContent()).toBe(
		'tool tool apply local tool',
	);
});

test('an empty draft can run a primary action once, but not while pending or from another editor', async () => {
	await page.keyboard.press('Control+Enter');
	await page.locator('textarea').press('Control+Enter');
	await page.getByRole('button', { name: /Apply/ }).click();
	expect(await page.locator('output').textContent()).toBe('apply apply apply');
	await page.getByLabel('Other editor').press('Control+Enter');
	await page.getByLabel('Pending').check();
	await page.keyboard.press('a');
	await page.keyboard.press('Control+Enter');
	await page.locator('textarea').press('Control+Enter');
	expect(await page.locator('output').textContent()).toBe('apply apply apply');
});

test('null removes submission and onsend still receives the draft text', async () => {
	const mode = page.getByLabel('Submission');
	await mode.selectOption('none');
	expect(await page.locator('button[type=submit]').count()).toBe(0);
	await page.locator('textarea').press('Control+Enter');
	await page.locator('textarea').blur();
	await page.keyboard.press('a');
	await mode.selectOption('text');
	await page.locator('textarea').press('Control+Enter');
	await page.locator('textarea').fill('hello');
	await page.locator('textarea').press('Control+Enter');
	expect(await page.locator('output').textContent()).toBe('hello');
});
