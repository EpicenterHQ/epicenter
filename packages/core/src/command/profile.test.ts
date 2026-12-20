import { expect, test } from 'bun:test';
import { Ok } from 'wellcrafted/result';
import { profileCommand } from './profile.js';

test('invalid hosted targets never read credentials or run commands', async () => {
	const unexpected = () => {
		throw Error('Unexpected profile access');
	};
	const host = {
		origin: 'https://example.org',
		secrets: { get: unexpected, set: unexpected, delete: unexpected },
	};
	for (const args of [
		['--profile'],
		['--profile', '../other'],
		['--profile', 'study', 'serve'],
		['--profile', 'study', '--url', 'https://elsewhere.example'],
		['--profile', 'study', '--port', '8000'],
		['--profile', 'study', 'build'],
		['login', '--profile', 'study', '--access', 'all'],
		['logout', '--profile', 'study', 'other'],
	]) {
		const { error } = await profileCommand(args, host, unexpected);
		expect(error?.name).toBe('NotStarted');
	}
});

test('a missing or expired profile cannot fall back to the local home', async () => {
	for (const value of [null, JSON.stringify({ token: 'test', expires: 0 })]) {
		const host = {
			origin: 'https://example.org',
			secrets: {
				get: async () => value,
				set: async () => {},
				delete: async () => true,
			},
		};
		const { error } = await profileCommand(
			['--profile', 'work', 'notes', 'entries'],
			host,
			async () => Ok(null),
		);
		expect(error?.name).toBe('NotStarted');
	}
});
