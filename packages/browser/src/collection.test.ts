import { expect, test } from 'bun:test';

import { unwrap } from 'wellcrafted/result';

import { local, materialize, read, sync } from './index';

test('two offline editors move and repaint one rectangle and merge its caption', async () => {
	const left = local.document('floor-plan'),
		right = local.document('second-device');
	await using a = unwrap(await left.open());
	await using b = unwrap(await right.open());
	const shapes = a.collection('shapes');
	const other = b.collection('shapes');
	unwrap(
		shapes.set('door', { x: 1, y: 2, width: 20, height: 40, fill: 'red' }),
	);
	unwrap(shapes.text('door').insert(0, 'door'));
	unwrap(await sync(left, right));
	unwrap(shapes.update('door', { x: 30 }));
	unwrap(other.update('door', { fill: 'blue' }));
	unwrap(shapes.text('door').insert(0, 'Front '));
	unwrap(other.text('door').insert(4, ' opens'));
	unwrap(await sync(left, right));
	const expected = {
		fields: { x: 30, y: 2, width: 20, height: 40, fill: 'blue' },
		body: 'Front door opens',
	};
	expect(shapes.get('door')).toEqual(expected);
	expect(other.get('door')).toEqual(expected);
	const file = unwrap(materialize(a)).get('floor-plan/shapes/door.md')!;
	expect(read(file).fields).toEqual(expected.fields);
	expect(read(file).body).toBe(expected.body);
});

test('fields are detached, replacements retain text and late edits cannot recreate a row', async () => {
	await using board = unwrap(await local.document('revisions').open());
	const shapes = board.collection('shapes');
	const points = [1, 2];
	unwrap(shapes.set('a', { points }));
	points.push(3);
	const copy = shapes.get('a')!;
	if (Array.isArray(copy.fields.points)) copy.fields.points.push(4);
	expect(shapes.get('a')?.fields.points).toEqual([1, 2]);
	const label = shapes.text('a');
	unwrap(label.insert(0, '🚪'));
	expect(label.insert(1, 'x').error?.name).toBe('InvalidUpdate');
	expect(shapes.update('a', { x: 10, y: NaN }).error?.name).toBe(
		'InvalidUpdate',
	);
	expect(shapes.get('a')?.fields).toEqual({ points: [1, 2] });
	unwrap(shapes.set('a', { x: 4 }));
	expect(shapes.entries()).toEqual([['a', { fields: { x: 4 }, body: '🚪' }]]);
	unwrap(shapes.delete('a'));
	expect(shapes.update('a', { x: 9 }).error?.name).toBe('InvalidUpdate');
	expect(shapes.get('a')).toBeUndefined();
	unwrap(shapes.set('a', { x: 5 }));
	expect(label.insert(0, 'late').error?.name).toBe('InvalidUpdate');
	expect(shapes.text('a').read()).toBe('');
});

test('closing one editor cancels its listeners and revokes collection writes', async () => {
	const ref = local.document('shared-plan');
	const a = unwrap(await ref.open());
	await using b = unwrap(await ref.open());
	const shapes = a.collection('shapes');
	unwrap(shapes.set('a', { x: 2 }));
	const label = shapes.text('a');
	const events = new EventTarget();
	events.addEventListener('move', () => shapes.update('a', { x: 4 }), {
		signal: a.signal,
	});
	const closing = a.close();
	expect(a.signal.aborted).toBe(true);
	expect(b.signal.aborted).toBe(false);
	events.dispatchEvent(new Event('move'));
	expect(shapes.delete('a').error?.name).toBe('DocumentClosed');
	expect(label.insert(0, 'late').error?.name).toBe('DocumentClosed');
	expect(() => shapes.entries()).toThrow();
	unwrap(await closing);
	expect(b.collection('shapes').get('a')?.fields.x).toBe(2);
});

test('one transaction accepts disjoint ranges or rejects the entire stale or invalid batch', async () => {
	await using notebook = unwrap(await local.document('ranges').open());
	const notes = notebook.collection('notes');
	unwrap(notes.set('one', {}));
	const body = notes.text('one');
	const base = 'a🚪z';
	unwrap(body.insert(0, base));
	let updates = 0;
	notebook.subscribe(() => updates++);
	const first = { from: 0, to: 1, insert: 'A' };
	for (const last of [
		{ from: 0, to: 2, insert: '' },
		{ from: 1, to: 2, insert: 'X' },
		{ from: 3, to: 5, insert: 'Z' },
		{ from: 3, to: 4, insert: '\ud800' },
		{ from: 4, to: 3, insert: 'x' },
	])
		expect(body.replace(base, [first, last]).error?.name).toBe('InvalidUpdate');
	expect(updates).toBe(0);
	expect(body.read()).toBe(base);
	unwrap(body.replace(base, [first, { from: 3, to: 4, insert: 'Z' }]));
	expect(body.replace(base, [first]).error?.name).toBe('InvalidUpdate');
	expect(updates).toBe(1);
	expect(body.read()).toBe('A🚪Z');
});
