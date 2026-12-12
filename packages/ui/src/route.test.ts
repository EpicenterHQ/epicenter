import { expect, test } from 'bun:test';
import { decodeSegment, parseHashSegments } from './route.js';

test('parseHashSegments returns empty list for root hashes', () => {
	expect(parseHashSegments('')).toEqual([]);
	expect(parseHashSegments('#')).toEqual([]);
	expect(parseHashSegments('#/')).toEqual([]);
});

test('parseHashSegments splits before decoding so encoded slashes stay inside one segment', () => {
	expect(parseHashSegments('#/words')).toEqual(['words']);
	expect(parseHashSegments('#/words/%E4%BD%A0%E5%A5%BD')).toEqual([
		'words',
		'你好',
	]);
	expect(parseHashSegments('#/ideas/tokyo%2Fkyoto/edit')).toEqual([
		'ideas',
		'tokyo/kyoto',
		'edit',
	]);
});

test('decodeSegment falls back to the raw string on invalid percent-encoding', () => {
	expect(decodeSegment('100%')).toBe('100%');
	expect(parseHashSegments('#/t/100%')).toEqual(['t', '100%']);
});
