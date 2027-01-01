import { expect, test } from 'bun:test';

import {
	decodeSegment,
	hashHref,
	isAppHref,
	normalizeHashHref,
	parseHashParams,
	parseHashSegments,
} from './route.js';

test('normalizeHashHref keeps hash URLs and prefixes bare paths with #', () => {
	expect(normalizeHashHref('#/')).toBe('#/');
	expect(normalizeHashHref('#/c/abc')).toBe('#/c/abc');
	expect(normalizeHashHref('#/?view=inbox')).toBe('#/?view=inbox');
	expect(normalizeHashHref('/c/abc')).toBe('#/c/abc');
	expect(normalizeHashHref('c/abc')).toBe('#/c/abc');
	expect(normalizeHashHref('/')).toBe('#/');
	expect(normalizeHashHref('')).toBe('#/');
});

test('hashHref encodes zero or more segments into a HashHref', () => {
	expect(hashHref()).toBe('#/');
	expect(hashHref('new')).toBe('#/new');
	expect(hashHref('c', 'abc')).toBe('#/c/abc');
	expect(hashHref('ideas', 'tokyo/kyoto', 'edit')).toBe(
		'#/ideas/tokyo%2Fkyoto/edit',
	);
});

test('parseHashSegments returns empty list for root and query-only hashes', () => {
	expect(parseHashSegments('')).toEqual([]);
	expect(parseHashSegments('#')).toEqual([]);
	expect(parseHashSegments('#/')).toEqual([]);
	expect(parseHashSegments('#/?view=inbox&open=a/b/c')).toEqual([]);
});

test('parseHashSegments splits before decoding so encoded slashes and question marks stay inside one segment', () => {
	expect(parseHashSegments('#/words')).toEqual(['words']);
	expect(parseHashSegments('#/words/%E4%BD%A0%E5%A5%BD')).toEqual([
		'words',
		'你好',
	]);
	expect(parseHashSegments('#/words/what%3F')).toEqual(['words', 'what?']);
	expect(parseHashSegments('#/connect?account=me%40example.com')).toEqual([
		'connect',
	]);
	expect(parseHashSegments('#/ideas/tokyo%2Fkyoto/edit')).toEqual([
		'ideas',
		'tokyo/kyoto',
		'edit',
	]);
});

test('parseHashParams reads query parameters after ?', () => {
	expect(parseHashParams('#/').size).toBe(0);
	const params = parseHashParams('#/?view=inbox&q=flight+check&open=a/b/c');
	expect(params.get('view')).toBe('inbox');
	expect(params.get('q')).toBe('flight check');
	expect(params.get('open')).toBe('a/b/c');
});

test('decodeSegment falls back to the raw string on invalid percent-encoding', () => {
	expect(decodeSegment('100%')).toBe('100%');
	expect(parseHashSegments('#/t/100%')).toEqual(['t', '100%']);
});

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
