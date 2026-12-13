import { isPlainObject } from './json.js';

/** The same fields that need multipart would lose their bytes in a JSON query key. */
export function isUpload(value: unknown): value is Blob | unknown[] {
	return (
		value instanceof Blob ||
		(Array.isArray(value) && value.some((item) => item instanceof Blob))
	);
}

/** Anonymous blobs never reveal a local filename. For a File[] preserve names and
 * types in JSON because multipart parsers can rewrite both. Order pairs the parts. */
export function actionBody(input: unknown) {
	if (!isPlainObject(input)) return JSON.stringify(input);
	const values = { ...input };
	let form: FormData | undefined;
	for (const [key, value] of Object.entries(input)) {
		if (!isUpload(value)) continue;
		form ??= new FormData();
		const parts = form;
		if (value instanceof Blob) {
			parts.append(`blob:${key}`, value, 'blob');
			values[key] = { type: value.type };
		} else {
			values[key] = value.map((file) => {
				if (!(file instanceof File))
					throw new TypeError(`${key} must contain only files`);
				parts.append(`blob:${key}`, file, 'blob');
				return { name: file.name, type: file.type };
			});
		}
	}
	if (!form) return JSON.stringify(input);
	form.append('input', JSON.stringify(values));
	return form;
}
