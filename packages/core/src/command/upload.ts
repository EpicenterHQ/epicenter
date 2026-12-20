import { Err, Ok } from 'wellcrafted/result';
import {
	DEFAULT_UPLOAD_BYTES,
	isUploadField,
	type ObjectSchema,
} from '../field.js';
import { isPlainObject, parseJson } from '../json.js';

/** One budget for the entire HTTP body, including metadata, headers and delimiters.
 * Exact file sizes and counts are checked independently before the action runs. */
const ENVELOPE_BYTES = 1024 * 1024;

/** Reject declared oversize bodies immediately. Stop chunked bodies at the same
 * limit before the platform's JSON or multipart parser can buffer more. */
export async function readInput(
	request: Request,
	schema: ObjectSchema,
	signal = request.signal,
) {
	const type = request.headers.get('content-type') ?? '';
	const multipart = /^multipart\/form-data\s*;/i.test(type);
	const fields = Object.values(schema.properties).filter(isUploadField);
	if (!fields.length && multipart)
		return Err('This action does not accept files');
	if (!fields.length) {
		try {
			const body = request.body
				? new Response(
						request.body.pipeThrough(new TransformStream(), { signal }),
					)
				: request;
			return Ok(parseJson(await body.text()));
		} catch {
			return Err(
				signal.aborted
					? 'Request cancelled'
					: 'Could not read the request body',
			);
		}
	}
	let limit = ENVELOPE_BYTES;
	for (const field of fields) {
		const bytes = field['x-maxBytes'] ?? DEFAULT_UPLOAD_BYTES;
		limit += multipart ? bytes : 4 * Math.ceil(bytes / 3);
	}
	const tooLarge = `Upload exceeds the request limit of ${limit} bytes`;
	if (Number(request.headers.get('content-length')) > limit) {
		void request.body?.cancel().catch(() => {});
		return Err(tooLarge);
	}
	if (!request.body) return Err('Missing request body');
	let received = 0;
	const stream = request.body.pipeThrough(
		new TransformStream<Uint8Array, Uint8Array>({
			transform(chunk, controller) {
				received += chunk.byteLength;
				if (received > limit) controller.error(new RangeError(tooLarge));
				else controller.enqueue(chunk);
			},
		}),
		{ signal },
	);
	const bounded = new Response(stream, { headers: { 'content-type': type } });
	try {
		if (!multipart) return Ok(parseJson(await bounded.text()));
		const input = readParts(await bounded.formData(), schema);
		return input ? Ok(input) : Err('Invalid multipart fields');
	} catch {
		if (signal.aborted) return Err('Upload cancelled');
		return Err(received > limit ? tooLarge : 'Could not read the upload');
	}
}

/** A plain form uses the action field names. The client sends one JSON input
 * part plus repeated blob:<field> parts so mixed inputs retain their types. */
function readParts(
	form: Awaited<ReturnType<Response['formData']>>,
	schema: ObjectSchema,
) {
	const json = form.get('input');
	const mixed = typeof json === 'string';
	if (mixed && form.getAll('input').length !== 1) return;
	const input: unknown = mixed ? parseJson(json) : Object.create(null);
	if (!isPlainObject(input)) return;
	const names = new Set(form.keys());
	if (mixed) names.delete('input');
	if (!names.size) return;
	for (const name of names) {
		if (mixed && !name.startsWith('blob:')) return;
		const key = mixed ? name.slice(5) : name;
		const field = schema.properties[key];
		if (!isUploadField(field) || (mixed && !Object.hasOwn(input, key))) return;
		const parts = form.getAll(name);
		if (!parts.every((part) => part instanceof File)) return;
		const meta = input[key];
		if (field.type === 'array') {
			if (parts.length > field.maxItems) return;
			if (!mixed) {
				input[key] = parts;
				continue;
			}
			if (!Array.isArray(meta) || meta.length !== parts.length) return;
			const files: File[] = [];
			for (const [i, part] of parts.entries()) {
				const entry: unknown = meta[i];
				if (
					!isPlainObject(entry) ||
					typeof entry.name !== 'string' ||
					typeof entry.type !== 'string'
				)
					return;
				files.push(new File([part], entry.name, { type: entry.type }));
			}
			input[key] = files;
		} else {
			const [part] = parts;
			if (!part || parts.length !== 1) return;
			if (mixed && !isPlainObject(meta)) return;
			const type = isPlainObject(meta) ? meta.type : part.type;
			if (typeof type !== 'string') return;
			input[key] = part.slice(0, part.size, type);
		}
	}
	return input;
}
