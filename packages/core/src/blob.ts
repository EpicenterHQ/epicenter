import { isPlainObject, parseJson } from './json.js';

/** A file part replaces the field's MIME hint in the JSON object. Bun infers
 * multipart types from filenames, so keep the hint and omit the private name. */
export function actionBody(input: unknown) {
	if (
		!isPlainObject(input) ||
		!Object.values(input).some((value) => value instanceof Blob)
	)
		return JSON.stringify(input);
	const form = new FormData();
	const values = { ...input };
	for (const [key, value] of Object.entries(input)) {
		if (!(value instanceof Blob)) continue;
		form.append(`blob:${key}`, value, 'blob');
		values[key] = { type: value.type };
	}
	form.append('input', JSON.stringify(values));
	return form;
}

/** Reject missing or repeated parts before an action can start. */
export async function readInput(request: Request) {
	if (
		!/^multipart\/form-data\s*;/i.test(
			request.headers.get('content-type') ?? '',
		)
	)
		return parseJson(await request.text());
	const form = await request.formData().catch(() => undefined);
	if (!form) return;
	// A file-only form needs no JSON envelope. Keep the field name and discard the filename.
	const json = form.get('input');
	if (typeof json !== 'string') {
		const files: Record<string, Blob> = Object.create(null);
		for (const [name, part] of form) {
			if (!(part instanceof Blob) || Object.hasOwn(files, name)) return;
			files[name] = part.slice(0, part.size, part.type);
		}
		return Object.keys(files).length ? files : undefined;
	}
	if (form.getAll('input').length !== 1) return;
	const input: unknown = parseJson(json);
	if (!isPlainObject(input)) return;
	for (const [name, part] of form) {
		if (name === 'input') continue;
		if (!name.startsWith('blob:') || !(part instanceof Blob)) return;
		const key = name.slice(5);
		const meta = input[key];
		if (
			!Object.hasOwn(input, key) ||
			!isPlainObject(meta) ||
			typeof meta.type !== 'string'
		)
			return;
		input[key] = part.slice(0, part.size, meta.type);
	}
	return input;
}
