export { type StaticFilesOptions, staticFiles } from './command/files.js';
import { type Collection, collection } from './collection.js';
import type { Fields } from './field.js';
import { fileRecords as mappedFiles } from './file-records.js';
import { recordValidator, type RecordValues } from './record-fields.js';

type Mapping = Parameters<typeof mappedFiles>;
export function fileRecords(...args: Mapping): Collection;
export function fileRecords<const F extends Fields>(
	...args: [...Mapping, fields: F]
): Collection<RecordValues<F>>;
export function fileRecords(
	files: Mapping[0],
	lock: Mapping[1],
	fields?: Fields,
) {
	return collection(
		mappedFiles(files, lock),
		fields && recordValidator(fields),
	);
}
