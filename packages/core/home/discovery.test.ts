import { expect, test } from 'bun:test';

import { objectSchema } from '../src/field.js';
import { catalogLinks, discover, type Link, resolvePage } from './discovery.js';

const input = objectSchema({});
const links = catalogLinks({
	version: '1',
	startedAt: '',
	tiles: [{ app: 'tasks', name: 'Things' }],
	apps: [
		{
			name: 'tasks',
			description: 'Things to do',
			actions: [
				{ name: 'list', description: 'Read open tasks', input },
				{ name: 'add', description: 'Create a reminder', input },
			],
		},
		{
			name: 'subtasks',
			description: 'Nested items',
			actions: [{ name: 'add', description: 'Add a step', input }],
		},
	],
	collections: [{ name: 'tasks', description: 'Live document', fields: [] }],
});
function ids(query: string, items = links) {
	return discover(items, query).map((item) => item.id);
}
test('one address per result, even when an app and collection share a name', () => {
	expect(new Set(links.map((link) => link.id)).size).toBe(links.length);
	expect(ids('')).toEqual([
		'/apps/tasks/',
		'#/actions/subtasks',
		'#/data/tasks',
	]);
	expect(ids('things')[0]).toBe('/apps/tasks/');
	expect(ids('tasks')).toContain('/apps/tasks/');
	expect(ids('tasks')).toContain('#/data/tasks');
	expect(ids('tasks')).toContain('#/actions/tasks/list');
});
test('an action list is a search over the same links, scoped to the exact app', () => {
	expect(ids(' > TASKS.')).toEqual([
		'#/actions/tasks/add',
		'#/actions/tasks/list',
	]);
	expect(ids('> tasks.a')).toEqual(['#/actions/tasks/add']);
	expect(ids('>')).toHaveLength(3);
	expect(ids('> missing.')).toEqual([]);
	expect(ids('> tasks  reminder')).toEqual(['#/actions/tasks/add']);
	expect(discover(links, 'reminder')[0]?.related).toBe(true);
});
test('a directory limits the whole search to the exact app, including related matches', () => {
	const scope = resolvePage(links, 'actions', ['tasks']).scope;
	if (!scope) throw new Error('Expected the Tasks directory');
	expect(scope.title).toBe('Things');
	expect(discover(links, '', scope)).toEqual(discover(links, '> tasks.'));
	for (const query of ['add', '> add', 'tasks.add', 'reminder']) {
		expect(discover(links, query, scope).map((item) => item.address)).toEqual([
			'tasks.add',
		]);
	}
	for (const query of ['subtasks.add', '> subtasks.add', 'step'])
		expect(discover(links, query, scope)).toEqual([]);
});

test('only complete addresses open catalog entries, and record IDs stay intact', () => {
	expect(resolvePage(links, 'actions', ['tasks', 'add']).action?.address).toBe(
		'tasks.add',
	);
	expect(resolvePage(links, 'data', ['tasks', 'a/b'])).toMatchObject({
		collection: { name: 'tasks' },
		selected: 'a/b',
	});
	expect(resolvePage(links, 'files', ['a', 'b', 'c']).directory).toBe('files');
	for (const [view, ...parts] of [
		['apps', 'extra'],
		['actions', 'missing'],
		['actions', 'tasks', 'missing'],
		['actions', 'tasks', 'add', 'extra'],
		['data', 'missing'],
		['data', 'tasks', ''],
		['data', 'tasks', 'a', 'b'],
		['unknown'],
	] as const) {
		expect(resolvePage(links, view, parts)).toHaveProperty('problem');
	}
});

test('the open folder or collection comes before global matches, never in action mode', () => {
	const file: Link = { id: '/files/add%20it', title: 'Add it', group: 'Files' };
	const items = [file, ...links];
	expect(ids('add', items)[0]).toBe(file.id);
	expect(ids('> add', items)).toEqual([
		'#/actions/subtasks/add',
		'#/actions/tasks/add',
	]);
	expect(ids('', items)).not.toContain(file.id);
});

test('Quick Open finds only the three sidebar views even before a home shares records', () => {
	const empty = catalogLinks({
		version: '1',
		startedAt: '',
		apps: [],
		tiles: [],
		collections: [],
	});
	for (const view of ['apps', 'data', 'files'])
		expect(ids(view, empty)).toEqual([`#/${view}`]);
	expect(ids('actions', empty)).toEqual([]);
	expect(ids('', empty)).toEqual([]);
});

test('a full address scopes only actions, even without the action prefix', () => {
	expect(ids('tasks.add')).toEqual(['#/actions/tasks/add']);
});
test('shared actions collapse after matching and keep the selected app address', () => {
	const items = catalogLinks({
		version: '1',
		startedAt: '',
		tiles: [],
		collections: [],
		apps: ['voice', 'chat', 'language'].map((name) => ({
			name,
			description: 'Speech',
			actions: [{ name: 'transcribe', description: 'Speech', input }],
		})),
		presentation: {
			'voice.transcribe': {
				title: 'Transcribe locally',
				detail: 'Parakeet',
				shared: 'voice.transcribe',
			},
			'chat.transcribe': {
				title: 'Transcribe locally',
				detail: 'Parakeet',
				shared: 'voice.transcribe',
			},
			'language.transcribe': {
				title: 'Transcribe Japanese',
				detail: 'Gemini',
				confirm: { label: 'Send to Gemini' },
			},
		},
	});
	expect(ids('> transcribe', items)).toEqual([
		'#/actions/language/transcribe',
		'#/actions/voice/transcribe',
	]);
	expect(ids('Parakeet', items)).toEqual(['#/actions/voice/transcribe']);
	expect(ids('chat.transcribe', items)).toEqual(['#/actions/chat/transcribe']);
	expect(ids('> chat.', items)).toEqual(['#/actions/chat/transcribe']);
	expect(
		discover(items, 'Parakeet', { app: 'chat' }).map((item) => item.address),
	).toEqual(['chat.transcribe']);
	expect(
		ids(
			'> transcribe',
			items.filter((item) => item.app !== 'voice'),
		),
	).toEqual(['#/actions/language/transcribe', '#/actions/chat/transcribe']);
	expect(discover(items, 'chat.transcribe')[0]).toMatchObject({
		id: '#/actions/chat/transcribe',
		app: 'chat',
		name: 'transcribe',
		address: 'chat.transcribe',
		identity: 'voice.transcribe',
		title: 'Transcribe locally',
		input,
	});
	expect(discover(items, 'Gemini')[0]).toMatchObject({
		identity: 'language.transcribe',
		confirm: { label: 'Send to Gemini' },
	});
});
test('a directory shows one action under two names, but both addresses still open', () => {
	const items = catalogLinks({
		version: '1',
		startedAt: '',
		tiles: [],
		collections: [],
		apps: [
			{
				name: 'mail',
				description: 'Messages',
				actions: ['check-receipt', 'check'].map((name) => ({
					name,
					description: 'Check receipt',
					input,
				})),
			},
		],
		presentation: { 'mail.check': { shared: 'mail.check-receipt' } },
	});
	const scope = resolvePage(items, 'actions', ['mail']).scope;
	if (!scope) throw new Error('Expected the Mail directory');
	expect(discover(items, '', scope)).toHaveLength(1);
	expect(discover(items, 'check', scope)[0]?.address).toBe(
		'mail.check-receipt',
	);
	expect(discover(items, 'mail.check', scope)[0]?.address).toBe('mail.check');
	expect(resolvePage(items, 'actions', ['mail', 'check']).action?.address).toBe(
		'mail.check',
	);
});

test('protocols require a full address, even in app directories and related results', () => {
	const items = catalogLinks({
		version: '1',
		startedAt: '',
		tiles: [],
		collections: [],
		apps: [
			{
				name: 'tasks',
				description: 'Work',
				actions: [
					{ name: 'sync', description: 'Exchange a vector', input },
					{ name: 'sync-now', description: 'Sync manually', input },
					{ name: 'check-send', description: 'Check', input },
				],
			},
		],
		presentation: { 'tasks.sync': { title: 'Connect', addressOnly: true } },
	});
	for (const query of [
		'',
		'>',
		'> tasks.',
		'tasks',
		'connect',
		'vector',
		'sync',
		'tasks.sy',
	]) {
		for (const within of [undefined, { app: 'tasks' }])
			expect(
				discover(items, query, within).map((item) => item.address),
			).not.toContain('tasks.sync');
	}
	expect(ids('> TASKS.sync', items)).toEqual([
		'#/actions/tasks/sync',
		'#/actions/tasks/sync-now',
	]);
	expect(ids('sync', items)).toEqual(['#/actions/tasks/sync-now']);
	expect(resolvePage(items, 'actions', ['tasks', 'sync']).action?.address).toBe(
		'tasks.sync',
	);
	expect(discover(items, 'check-send')[0]?.title).toBe('Check send');
});
