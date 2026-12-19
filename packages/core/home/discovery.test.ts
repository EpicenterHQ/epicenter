import { expect, test } from 'bun:test';
import { objectSchema } from '../src/field.js';
import { catalogLinks, discover, type Link } from './discovery.js';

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

test('Quick Open finds all four views even before a home shares records', () => {
	const empty = catalogLinks({
		version: '1',
		startedAt: '',
		apps: [],
		tiles: [],
		collections: [],
	});
	for (const view of ['apps', 'data', 'actions', 'files'])
		expect(ids(view, empty)).toEqual(['#/' + view]);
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
test('developer actions fold only when browsing and stay searchable by title or address', () => {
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
					{ name: 'materialize', description: 'Export', input },
					{ name: 'check-send', description: 'Check', input },
				],
			},
		],
		presentation: {
			'tasks.materialize': { title: 'Write files', developer: true },
		},
	});
	for (const query of ['>', '> tasks.', 'tasks'])
		expect(
			discover(items, query)
				.filter((m) => m.folded)
				.map((m) => m.address),
		).toEqual(['tasks.materialize']);
	for (const query of ['write files', 'tasks.materialize', '> materialize'])
		expect(discover(items, query)[0]?.folded).toBeFalsy();
	expect(discover(items, 'check-send')[0]?.title).toBe('Check send');
});
