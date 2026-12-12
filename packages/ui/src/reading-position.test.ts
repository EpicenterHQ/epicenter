import { afterEach, expect, test } from 'bun:test';
import { createReadingPosition } from './reading-position.js';

const original = globalThis.ResizeObserver;
afterEach(() => {
	if (original) globalThis.ResizeObserver = original;
	else Reflect.deleteProperty(globalThis, 'ResizeObserver');
});

function thread() {
	let resize: () => void;
	globalThis.ResizeObserver = class {
		constructor(callback: () => void) {
			resize = callback;
		}
		observe() {}
		unobserve() {}
		disconnect() {}
	} as unknown as typeof ResizeObserver;

	const box = {
		clientHeight: 300,
		scrollHeight: 1200,
		scrollTop: 0,
		getBoundingClientRect: () => ({ top: 100 }),
	};
	const answer = {
		top: 500,
		getBoundingClientRect: () => ({ top: 100 + answer.top - box.scrollTop }),
		contains: (node: unknown) => node === answer,
	};
	const content = {
		parentElement: box,
		firstElementChild: answer,
		lastElementChild: answer,
		contains: answer.contains,
	};
	const reading = createReadingPosition();
	reading.watch(content as unknown as HTMLElement);
	return { box, answer, content, reading, resize: () => resize() };
}

test('revealing an answer stops following before the first scroll event, until followLatest', () => {
	const { reading, box, answer, resize } = thread();
	reading.reveal(answer as unknown as HTMLElement);
	box.scrollHeight += 100;
	resize();
	expect(box.scrollTop).toBe(500);
	reading.followLatest();
	expect(box.scrollTop).toBe(box.scrollHeight);
	box.scrollHeight += 100;
	resize();
	expect(box.scrollTop).toBe(box.scrollHeight);
});

test('a request after the answer gets priority when opening a chat', () => {
	const { reading, box, answer, content } = thread();
	content.lastElementChild = { ...answer, contains: () => false };
	reading.reveal(answer as unknown as HTMLElement, { ifLast: true });
	expect(box.scrollTop).toBe(box.scrollHeight);
});

test('incoming text and manual scrolling during a history request preserve the new reading position', () => {
	const { reading, box, answer, content, resize } = thread();
	reading.scrolled();
	reading.hold();
	box.scrollHeight += 100;
	resize();
	expect(box.scrollTop).toBe(0);
	box.scrollTop = 75;
	reading.scrolled();
	content.firstElementChild = { ...answer };
	answer.top += 350;
	box.scrollHeight += 350;
	resize();
	expect(box.scrollTop).toBe(425);
});
