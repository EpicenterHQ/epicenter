/**
 * Confirmation dialog operation ownership.
 * Compiles the real component's module script with Svelte, without exporting
 * production helpers or replacing runes. Failure stays retryable, duplicate
 * submissions are ignored, and stale completion cannot change a newer dialog.
 */
import { expect, test } from 'bun:test';
import { compileModule, parse } from 'svelte/compiler';

const source = await Bun.file(
	new URL('./confirmation-dialog.svelte', import.meta.url),
).text();
const moduleScript = parse(source, { modern: true }).module;
if (!moduleScript) throw new Error('Confirmation dialog has no module script');
const javascript = new Bun.Transpiler({ loader: 'ts' }).transformSync(
	source.slice(
		source.indexOf('>', moduleScript.start) + 1,
		source.lastIndexOf('</script>', moduleScript.end),
	),
);
const compiled = compileModule(javascript, {
	filename: 'confirmation-dialog.svelte.js',
}).js.code;
// Execute compiler output with the installed runtime. Only its module import
// and export syntax changes; the state machine and rune operations are intact.
const dialog: typeof import('./confirmation-dialog.svelte').confirmationDialog =
	new Function(
		'$',
		compiled
			.replace(/^import .*;$/m, '')
			.replace('export const confirmationDialog =', 'return'),
	)(await import(import.meta.resolve('svelte/internal/client')));

for (const fails of ['synchronously', 'asynchronously'] as const) {
	test(`a confirmation that fails ${fails} keeps the typed text and can be retried`, async () => {
		let calls = 0;
		dialog.open({
			title: 'Delete',
			description: 'Delete item',
			input: { confirmationText: 'DELETE' },
			onConfirm() {
				if (++calls > 1) return;
				if (fails === 'synchronously') throw new Error('offline');
				return Promise.reject(new Error('offline'));
			},
		});
		dialog.inputText = 'DELETE';
		await expect(dialog.confirm()).rejects.toThrow('offline');
		expect(dialog.isOpen).toBe(true);
		expect(dialog.isPending).toBe(false);
		expect(dialog.hasFailed).toBe(true);
		expect(dialog.inputText).toBe('DELETE');
		await dialog.confirm();
		expect(calls).toBe(2);
		expect(dialog.hasFailed).toBe(false);
		expect(dialog.isOpen).toBe(false);
	});
}

test('pending confirmation ignores duplicate submission', async () => {
	const pending = Promise.withResolvers<void>();
	let calls = 0;
	dialog.open({
		title: 'Delete',
		description: 'Delete item',
		onConfirm() {
			calls++;
			return pending.promise;
		},
	});
	const first = dialog.confirm();
	const second = dialog.confirm();
	expect(calls).toBe(1);
	expect(dialog.isPending).toBe(true);
	pending.resolve();
	await Promise.all([first, second]);
	expect(dialog.isPending).toBe(false);
	expect(dialog.isOpen).toBe(false);
});

for (const rejects of [false, true]) {
	test(`stale ${rejects ? 'failure' : 'success'} cannot change a reopened dialog`, async () => {
		const old = Promise.withResolvers<void>();
		const next = Promise.withResolvers<void>();
		let calls = 0;
		const options = {
			title: 'Delete',
			description: 'Delete item',
			onConfirm: () => (++calls === 1 ? old.promise : next.promise),
		};
		dialog.open(options);
		const first = dialog.confirm().catch(() => undefined);
		// Reusing the caller's options object still opens a distinct dialog.
		dialog.open(options);
		const second = dialog.confirm();
		if (rejects) old.reject(new Error('offline'));
		else old.resolve();
		await first;
		expect(dialog.isOpen).toBe(true);
		expect(dialog.isPending).toBe(true);
		expect(dialog.hasFailed).toBe(false);
		next.resolve();
		await second;
		expect(dialog.isOpen).toBe(false);
	});
}

test('cancel cannot dismiss an operation while it is pending', async () => {
	const pending = Promise.withResolvers<void>();
	let cancellations = 0;
	dialog.open({
		title: 'Delete',
		description: 'Delete item',
		onConfirm: () => pending.promise,
		onCancel() {
			cancellations++;
		},
	});
	const confirming = dialog.confirm();
	dialog.cancel();
	expect(dialog.isOpen).toBe(true);
	expect(cancellations).toBe(0);
	pending.resolve();
	await confirming;
});

test('closing the dialog while pending keeps it closed after the action fails', async () => {
	const pending = Promise.withResolvers<void>();
	dialog.open({
		title: 'Delete',
		description: 'Delete item',
		onConfirm: () => pending.promise,
	});
	const confirming = dialog.confirm().catch(() => undefined);
	dialog.isOpen = false;
	pending.reject(new Error('offline'));
	await confirming;
	expect(dialog.isOpen).toBe(false);
	expect(dialog.isPending).toBe(false);
});
