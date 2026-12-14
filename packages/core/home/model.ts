import type { TSchema } from 'typebox';
import type { ConsoleEntry, Listing } from '../src/call.js';
import type { Collection } from '../src/epicenter.js';
import { isPlainObject } from '../src/json.js';
import { uploadOf } from '../src/upload.js';

export type Catalog = Listing & {
	presentation?: Record<string, ConsoleEntry>;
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
	const upload = uploadOf(schema);
	if (upload) return upload.kind;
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
	const upload = uploadOf(schema);
	if (upload) {
		const files = Array.from(input.files ?? []);
		if (upload.kind === 'files') {
			if (files.length < upload.minItems || files.length > upload.maxItems)
				throw new Error(
					`Choose between ${upload.minItems} and ${upload.maxItems} files for ${name}`,
				);
		} else if (!files.length) throw new Error(`Choose a file for ${name}`);
		if (files.reduce((sum, file) => sum + file.size, 0) > upload.maxBytes)
			throw new Error(`${name} exceeds the file size limit`);
		return upload.kind === 'files' ? files : files[0];
	}
	const kind = control(schema);
	const text = input.text;
	if (Array.isArray(kind)) {
		if (!text) throw new Error(`Choose a value for ${name}`);
		return kind[Number(text)];
	}
	if (kind === 'number') {
		if (!text.trim() || !Number.isFinite(Number(text)))
			throw new Error(`Enter a number for ${name}`);
		return Number(text);
	}
	if (kind === 'json') {
		try {
			return JSON.parse(text);
		} catch {
			throw new Error(`Enter valid JSON for ${name}`);
		}
	}
	return text;
}
