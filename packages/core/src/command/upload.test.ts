import { expect, test } from 'bun:test';

import { Type } from 'typebox';

import { field, objectSchema } from '../field.js';
import { readInput } from './upload.js';

const schema = objectSchema({
	files: field.files({ maxBytes: 4, maxItems: 2 }),
});

const plainSchema = objectSchema({
	body: Type.String(),
});

test('JSON cannot borrow the multipart file budget', async () => {
	const request = new Request('http://localhost/', {
		method: 'POST',
		body: ' '.repeat(1024 * 1024 + 1),
		headers: { 'content-type': 'application/json' },
	});
	expect((await readInput(request, schema)).error).toContain('request limit');
});

test('non-upload JSON actions enforce the same request limit', async () => {
	const request = new Request('http://localhost/', {
		method: 'POST',
		body: ' '.repeat(1024 * 1024 + 1),
		headers: { 'content-type': 'application/json' },
	});
	expect((await readInput(request, plainSchema)).error).toContain(
		'request limit',
	);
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
