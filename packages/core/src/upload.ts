import { isPlainObject } from './json.js';

export const DEFAULT_UPLOAD_BYTES = 16 * 1024 * 1024;

export type Upload =
	| { kind: 'blob'; maxBytes: number }
	| { kind: 'files'; maxBytes: number; maxItems: number; minItems: number };

export type EncodedBlob = { bytes: string; type?: string };
export type EncodedFile = EncodedBlob & { name: string };

function count(value: unknown): value is number {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** One reader for serve, the form and the CLI, including listings from 0.4. */
export function uploadOf(schema: unknown): Upload | undefined {
	if (!isPlainObject(schema)) return;
	const legacy = schema['x-epicenter-blob'] === true;
	const upload = schema['x-epicenter-upload'];
	if (!legacy && upload === undefined) return;
	const maxBytes =
		legacy && upload === undefined
			? (schema['x-maxBytes'] ?? DEFAULT_UPLOAD_BYTES)
			: !legacy && isPlainObject(upload)
				? upload.maxBytes
				: undefined;
	if (count(maxBytes)) {
		if (schema.type === (legacy ? 'string' : 'object'))
			return { kind: 'blob', maxBytes };
		const { maxItems, minItems = 0 } = schema;
		if (
			schema.type === 'array' &&
			count(maxItems) &&
			maxItems > 0 &&
			count(minItems) &&
			minItems <= maxItems
		)
			return { kind: 'files', maxBytes, minItems, maxItems };
	}
	throw new Error('Invalid upload declaration');
}

/** Only direct action arguments are decoded. Walk schema positions, never
 * literal values, descriptions or property names that happen to match a marker. */
export function rejectUploads(schema: unknown, path: string) {
	if (!isPlainObject(schema)) return;
	if (uploadOf(schema))
		throw new Error(`${path}: uploads must be top-level action fields`);
	for (const key of [
		'properties',
		'patternProperties',
		'$defs',
		'definitions',
		'dependentSchemas',
	]) {
		const map = schema[key];
		if (isPlainObject(map))
			for (const [name, child] of Object.entries(map))
				rejectUploads(child, `${path}.${name}`);
	}
	for (const key of [
		'items',
		'prefixItems',
		'anyOf',
		'allOf',
		'oneOf',
		'not',
		'contains',
		'additionalProperties',
		'additionalItems',
		'if',
		'then',
		'else',
		'unevaluatedProperties',
		'unevaluatedItems',
		'propertyNames',
	]) {
		const child = schema[key];
		if (Array.isArray(child))
			for (const item of child) rejectUploads(item, `${path}.${key}`);
		else rejectUploads(child, `${path}.${key}`);
	}
}
