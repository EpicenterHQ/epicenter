import { expect, test } from 'bun:test';

import { fieldAttributes } from './field-context';

test('a field keeps its label and combines its help with an additional description', () => {
	const control = {
		id: 'schedule',
		'aria-describedby': 'hint error',
		'aria-invalid': true,
	};
	const field = { labelId: 'caption', control };
	expect(
		fieldAttributes(field, {
			'aria-describedby': 'timezone',
			'aria-invalid': false,
		}),
	).toEqual({
		id: 'schedule',
		'aria-labelledby': 'caption',
		'aria-describedby': 'hint error timezone',
		'aria-invalid': true,
	});
});

test('clearing the field error preserves independent validation and help', () => {
	const props = {
		'aria-invalid': 'grammar',
		'aria-describedby': 'help',
	} as const;
	const field = {
		labelId: 'name',
		control: {
			id: 'title',
			'aria-describedby': undefined,
			'aria-invalid': undefined,
		},
	};
	expect(fieldAttributes(field, props)).toMatchObject(props);
	expect(fieldAttributes(undefined, props)).toEqual({});
});
