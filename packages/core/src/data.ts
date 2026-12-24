import { type Collection, collection } from './collection.js';
import type { Fields } from './field.js';
import { markdownRecords } from './markdown-records.js';
import { isName } from './name.js';
import { recordValidator, type RecordValues } from './record-fields.js';

export type DataDef = { description: string; fields: Fields };
type Schema = Record<string, DataDef>;
type Registered<S extends Schema> = {
	[K in keyof S & string]: Pick<S[K], 'fields' | 'description'> &
		Collection<RecordValues<S[K]['fields']>>;
};

/** Each registered collection owns data/<name>/<key>.md. The same schema validates reads and writes. */
export function defineData<const S extends Schema>(
	home: string,
	schema: S,
): Registered<S> {
	return Object.fromEntries(
		Object.entries(schema).map(([name, { description, fields }]) => {
			if (!isName(name) || name.length > 63)
				throw Error('Invalid collection name: ' + name);
			const store = markdownRecords(home, name);
			return [
				name,
				{
					description,
					fields,
					...collection(store, recordValidator(fields)),
				},
			];
		}),
	) as Registered<S>;
}
