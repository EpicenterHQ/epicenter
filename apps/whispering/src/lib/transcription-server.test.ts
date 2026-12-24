import { expect, test } from 'bun:test';

import { originOf } from './transcription-server';

test('originOf keeps https and loopback http addresses only', () => {
	expect(originOf('https://api.openai.com/v1')).toBe('https://api.openai.com');
	expect(originOf(' http://localhost:8000/v1/ ')).toBe('http://localhost:8000');
	expect(originOf('http://127.0.0.1:8000/v1')).toBe('http://127.0.0.1:8000');
	expect(originOf('http://api.openai.com/v1')).toBeUndefined();
	expect(originOf('https://api.openai.com./v1')).toBeUndefined();
	expect(originOf('api.openai.com/v1')).toBeUndefined();
	expect(originOf('ftp://example.com')).toBeUndefined();
	expect(originOf('')).toBeUndefined();
});
