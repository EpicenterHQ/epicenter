// From packages/ui: bun run gallery && bun --install=force checks/downloads.mjs
import assert from 'node:assert/strict';

import { chromium, webkit } from 'playwright-core@1.65.2';

const gallery = new URL(
	'../gallery/dist/index.html#/Downloads',
	import.meta.url,
);
for (const engine of [chromium, webkit]) {
	const browser = await engine.launch();
	try {
		const page = await browser.newPage();
		page.setDefaultTimeout(4000);
		await page.goto(gallery.href);
		const filter = page.getByRole('searchbox', { name: 'Recording downloads' });
		const clear = page.getByRole('button', { name: 'Clear', exact: true });
		assert(await clear.isDisabled());
		await filter.fill('Opening');
		const menu = page.getByRole('button', { name: 'Actions for Opening' });
		await menu.click();
		const finish = page.getByRole('menuitem', { name: 'Finish download' });
		assert(await finish.isDisabled());
		await page.getByRole('menuitem', { name: 'Reset progress' }).click();
		const row = page.getByRole('row', { name: /Opening/ });
		await row.getByText('0%', { exact: true }).waitFor();
		await menu.press('Enter');
		await finish.press('Enter');
		await row.getByText('100%', { exact: true }).waitFor();
		await clear.click();
		assert.equal(await filter.inputValue(), '');
		assert(await clear.isDisabled());
		console.log(`${engine.name()}: Downloads commands passed`);
	} finally {
		await browser.close();
	}
}
