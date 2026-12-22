import { expect, test } from 'bun:test';
import { Ok } from 'wellcrafted/result';
import { defineAction } from '../action.js';
import { field, objectSchema } from '../field.js';
import { programOf } from './program.js';
import { callAction } from './run.js';
import { readInput } from './upload.js';

const schema = objectSchema({
	files: field.files({ maxBytes: 4, maxItems: 2 }),
});

test('JSON cannot borrow the multipart file budget', async () => {
	const request = new Request('http://localhost/', {
		method: 'POST',
		body: ' '.repeat(1024 * 1024 + 1),
		headers: { 'content-type': 'application/json' },
	});
	expect((await readInput(request, schema)).error).toContain('request limit');
});

test('abandoning an upload releases the input stream without waiting for EOF', async () => {
	const controller = new AbortController();
	const cancelled = Promise.withResolvers<void>();
	const request = new Request('http://localhost/', {
		method: 'POST',
		body: new ReadableStream({ cancel: () => cancelled.resolve() }),
		signal: controller.signal,
	});
	const result = readInput(request, schema);
	controller.abort();
	await cancelled.promise;
	expect((await result).error).toBe('Upload cancelled');
});

for (const type of [
	'multipart/form-data; boundary=sample',
	'application/json',
]) {
	test(`an oversized ${type} upload stops without waiting for EOF`, async () => {
		for (const known of [true, false]) {
			let cancelled = false;
			let pulled = 0;
			const body = new ReadableStream<Uint8Array>({
				pull(controller) {
					if (++pulled > 12) return controller.close();
					controller.enqueue(new Uint8Array(256 * 1024));
				},
				cancel() {
					cancelled = true;
				},
			});
			const request = new Request('http://localhost/', {
				method: 'POST',
				body,
				headers: {
					'content-type': type,
					...(known ? { 'content-length': '3000000' } : {}),
				},
			});
			expect((await readInput(request, schema)).error).toContain(
				'request limit',
			);
			await Bun.sleep(0);
			expect(cancelled).toBe(true);
			expect(pulled).toBeLessThan(known ? 2 : 12);
		}
	});
}

test('a broken or aborted non-upload request body answers NotStarted instead of Threw', async () => {
	const action = defineAction({
		description: 'Echo',
		input: { text: field.text() },
		run: ({ text }) => Ok(text),
	});
	const program = programOf(
		{ apps: { demo: { description: 'Demo', actions: { echo: action } } } },
		'/tmp',
	);
	const broken = new Request('http://localhost/', {
		method: 'POST',
		body: new ReadableStream({
			start(controller) {
				controller.error(new Error('connection reset'));
			},
		}),
	});
	const failed = await callAction(program, {
		app: 'demo',
		action: 'echo',
		input: broken,
	});
	expect(failed.error?.name).toBe('NotStarted');

	const controller = new AbortController();
	const cancelled = Promise.withResolvers<void>();
	const hanging = new Request('http://localhost/', {
		method: 'POST',
		body: new ReadableStream({ cancel: () => cancelled.resolve() }),
	});
	const pending = callAction(
		program,
		{ app: 'demo', action: 'echo', input: hanging },
		{ signal: controller.signal },
	);
	controller.abort();
	await cancelled.promise;
	expect((await pending).error?.name).toBe('NotStarted');
});
