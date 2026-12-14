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
