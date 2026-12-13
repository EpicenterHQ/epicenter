import { isPlainObject } from './json.js';

/** Anonymous blobs never reveal a local filename. For a File[] preserve names and
 * types in JSON because multipart parsers can rewrite both. Order pairs the parts. */
export function actionBody(input: unknown) {
	if (!isPlainObject(input)) return JSON.stringify(input);
	const values = { ...input };
	let form: FormData | undefined;
	for (const [key, value] of Object.entries(input)) {
		if (value instanceof Blob) {
			form ??= new FormData();
			form.append(`blob:${key}`, value, 'blob');
			values[key] = { type: value.type };
		} else if (
			Array.isArray(value) &&
			value.some((item) => item instanceof Blob)
		) {
			form ??= new FormData();
			const parts = form;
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
