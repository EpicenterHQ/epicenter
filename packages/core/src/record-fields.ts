import { type Static, type TObject, Type } from 'typebox';
import { Value } from 'typebox/value';

import type { Fields, Flat } from './field.js';
import { type FieldValues, isFieldKey } from './markdown.js';

export type RecordValues<F extends Fields> =
	Flat<Static<TObject<F>>> extends infer V extends FieldValues ? V : never;

/** Validate declared fields while retaining other writers' Markdown metadata. */
export function recordValidator(fields: Fields) {
	for (const key of Object.keys(fields))
		if (!isFieldKey(key)) throw Error(`Invalid field name: ${key}`);
	const shape = Type.Object(fields);
	return (values: FieldValues) => Value.Check(shape, values);
}
