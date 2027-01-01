import { expect, test } from 'bun:test';

import { isAppHref } from './route.js';

test('command links stay inside an app', () => {
	expect(isAppHref('#/new')).toBe(true);
	for (const href of ['/#/home', '/notes/#/n/123', '/agents/pi/#/c/123'])
		expect(isAppHref(href)).toBe(true);
	for (const href of [
		'//host/',
		'https://host/',
		'/apps/../#/x',
		'/agents//pi/#/',
		'/apps/%2e%2e/#/',
	]) {
		expect(isAppHref(href)).toBe(false);
	}
});
