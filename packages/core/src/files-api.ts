export { type StaticFilesOptions, staticFiles } from './command/files.js';
import { collection } from './collection.js';
import { fileRecords as mappedFiles } from './file-records.js';
import type { FieldValues } from './markdown.js';

export function fileRecords<F extends FieldValues = FieldValues>(
	...args: Parameters<typeof mappedFiles>
) {
	return collection<F>(mappedFiles(...args));
}
