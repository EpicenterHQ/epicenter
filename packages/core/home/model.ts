import type { TSchema } from 'typebox';
import type { Listing } from '../src/call.js';
import type { Collection } from '../src/epicenter.js';
import { isPlainObject } from '../src/json.js';

export type Catalog = Listing & {
	tiles: { app: string; name: string; icon?: string }[];
	collections: { name: string; description: string; fields: string[] }[];
};

export type Rows = Awaited<ReturnType<Collection['list']>>;
export type Entry = { name: string; folder: boolean };

export async function read<T>(path: string, signal: AbortSignal): Promise<T> {
	const response = await fetch(`/apps/home.ui/${path}`, {
		signal,
		headers: path.startsWith('data/')
			? { 'x-epicenter-read': 'collection' }
			: {},
	});
	if (!response.ok)
		throw new Error((await response.text()) || response.statusText);
	return response.json() as Promise<T>;
}

export function filePath(parts: string[]) {
	return parts.map(encodeURIComponent).join('/');
}

// A choice's position stays in the UI. Its original value, even false or
// the empty string, travels over the wire. The server validates every input.
export function control(schema: TSchema) {
	if (!isPlainObject(schema)) return 'json';
	if (schema['x-epicenter-blob'] === true)
		return schema.type === 'array' ? 'files' : 'blob';
	if (Array.isArray(schema.enum)) return schema.enum as unknown[];
	if (Object.hasOwn(schema, 'const')) return [schema.const];
	if (
		Array.isArray(schema.anyOf) &&
		schema.anyOf.every(
			(item) =>
				isPlainObject(item) &&
				(Object.hasOwn(item, 'const') || item.type === 'null'),
		)
	)
		return schema.anyOf.map((item) => (item.const ?? null) as unknown);
	switch (schema.type) {
		case 'boolean':
			return [true, false];
		case 'number':
		case 'integer':
			return 'number';
		case 'string':
			return schema.format === 'date' ? 'date' : 'text';
		default:
			return 'json';
	}
}

export type InputValue = { enabled: boolean; text: string; files?: FileList };

export function readInputValue(
	name: string,
	schema: TSchema,
	input: InputValue,
) {
	const kind = control(schema);
	const text = input.text;
	if (Array.isArray(kind)) {
		if (!text) throw new Error('Choose a value for ' + name);
		return kind[Number(text)];
	}
	if (kind === 'files' || kind === 'blob') {
		if (!input.files?.length) throw new Error('Choose a file for ' + name);
		return kind === 'files' ? Array.from(input.files) : input.files[0];
	}
	if (kind === 'number') {
		if (!text.trim() || !Number.isFinite(Number(text)))
			throw new Error('Enter a number for ' + name);
		return Number(text);
	}
	if (kind === 'json') {
		try {
			return JSON.parse(text);
		} catch {
			throw new Error('Enter valid JSON for ' + name);
		}
	}
	return text;
}
