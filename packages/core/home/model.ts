import type { ConsoleEntry, Listing } from '../src/call.js';
import type { Collection } from '../src/epicenter.js';
import type { ObjectSchema } from '../src/field.js';
import { DEFAULT_UPLOAD_BYTES, isUploadField } from '../src/field.js';
import { isPlainObject, parseJson } from '../src/json.js';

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

export type FormField = {
	name: string;
	hint?: string;
	/** Only fields with an Include checkbox have checkbox state. */
	include?: boolean;
} & (
	| ({ files?: FileList; maxBytes: number } & (
			| { kind: 'blob' }
			| { kind: 'files'; minItems: number; maxItems: number }
	  ))
	| { kind: 'text' | 'date' | 'date-time' | 'number' | 'json'; text: string }
	| {
			kind: 'choice';
			text: string;
			options: { value: string; label: string; raw: unknown }[];
	  }
);

// A union is a choice only if every branch is finite. A date or an empty
// string, for example, must still accept any date.
function choiceValues(schema: unknown): unknown[] | undefined {
	if (!isPlainObject(schema)) return;
	if (Array.isArray(schema.enum)) return schema.enum;
	if (Object.hasOwn(schema, 'const')) return [schema.const];
	if (Array.isArray(schema.anyOf)) {
		const values = new Set<unknown>();
		for (const branch of schema.anyOf) {
			const choices = choiceValues(branch);
			if (!choices) return;
			for (const value of choices) values.add(value);
		}
		return [...values];
	}
	if (schema.type === 'boolean') return [true, false];
	if (schema.type === 'null') return [null];
}

const omit = { value: 'omit', label: 'Omit', raw: undefined };

function choiceLabel(raw: unknown, required: boolean): string {
	if (raw === true) return 'Yes';
	if (raw === false) return 'No';
	if (raw === null && !required) return 'Clear';
	if (typeof raw === 'string' && raw)
		return required ? raw : raw.charAt(0).toUpperCase() + raw.slice(1);
	return JSON.stringify(raw);
}

function createField(
	name: string,
	source: unknown,
	required: boolean,
): FormField {
	const schema = isPlainObject(source) ? source : {};
	const hint =
		typeof schema.description === 'string' ? schema.description : undefined;
	const base = { name, hint, include: required ? undefined : false };
	if (isUploadField(schema)) {
		const maxBytes = schema['x-maxBytes'] ?? DEFAULT_UPLOAD_BYTES;
		return schema.type === 'array'
			? {
					...base,
					kind: 'files',
					maxBytes,
					minItems: schema.minItems ?? 0,
					maxItems: schema.maxItems,
				}
			: { ...base, kind: 'blob', maxBytes };
	}

	const choices = choiceValues(schema);
	if (choices?.length) {
		// Radio IDs stay in the UI. Omission, null, false and empty text
		// stay distinct, even if a literal string is named "Omit" or "Clear".
		const options = choices.map((raw, i) => ({
			value: String(i),
			label: choiceLabel(raw, required),
			raw,
		}));
		if (!required) options.unshift(omit);
		const labels = new Set(options.map((option) => option.label));
		if (labels.size !== options.length) {
			for (const option of options)
				if (typeof option.raw === 'string')
					option.label = JSON.stringify(option.raw);
		}
		return {
			name,
			hint,
			kind: 'choice',
			text: required ? '' : omit.value,
			options,
		};
	}
	switch (schema.type) {
		case 'number':
		case 'integer':
			return { ...base, kind: 'number', text: '' };
		case 'string':
			return {
				...base,
				kind:
					schema.format === 'date' || schema.format === 'date-time'
						? schema.format
						: 'text',
				text: '',
			};
		default:
			return { ...base, kind: 'json', text: '' };
	}
}

export function createFields(input: ObjectSchema) {
	return Object.entries(input.properties).map(([name, schema]) =>
		createField(name, schema, input.required.includes(name)),
	);
}

function readValue(field: FormField): unknown {
	const { name } = field;
	switch (field.kind) {
		case 'blob':
		case 'files': {
			const files = Array.from(field.files ?? []);
			if (field.kind === 'files') {
				if (files.length < field.minItems || files.length > field.maxItems)
					throw new Error(
						`Choose between ${field.minItems} and ${field.maxItems} files for ${name}`,
					);
			} else if (!files.length) throw new Error(`Choose a file for ${name}`);
			if (files.reduce((sum, file) => sum + file.size, 0) > field.maxBytes)
				throw new Error(`${name} exceeds the file size limit`);
			return field.kind === 'files' ? files : files[0];
		}
		case 'choice': {
			const option = field.options.find((item) => item.value === field.text);
			if (!option) throw new Error(`Choose a value for ${name}`);
			return option.raw;
		}
		case 'number':
			if (!field.text.trim() || !Number.isFinite(Number(field.text)))
				throw new Error(`Enter a number for ${name}`);
			return Number(field.text);
		case 'json': {
			const value = parseJson(field.text);
			if (value === undefined) throw new Error(`Enter valid JSON for ${name}`);
			return value;
		}
		default:
			return field.text;
	}
}

export function readFields(fields: FormField[]) {
	const entries: [string, unknown][] = [];
	for (const field of fields) {
		if (field.include === false) continue;
		const value = readValue(field);
		if (value !== undefined) entries.push([field.name, value]);
	}
	return Object.fromEntries(entries);
}

// Record bodies stay plain text except for inline links to files in this home.
export function recordBody(body: string, path?: string) {
	const parts: { text: string; href?: string }[] = [];
	let start = 0;
	if (path) {
		for (const match of body.matchAll(
			/(?<![!\\])\[([^[\]\r\n]+)\]\(([^()\s]+)\)/g,
		)) {
			const [, label, target] = match;
			if (!label || !target) continue;
			const href = relativeFile(path, target);
			if (!href) continue;
			if (start < match.index)
				parts.push({ text: body.slice(start, match.index) });
			parts.push({ text: label, href });
			start = match.index + match[0].length;
		}
	}
	if (start < body.length) parts.push({ text: body.slice(start) });
	return parts;
}

function relativeFile(path: string, target: string) {
	if (target.startsWith('/') || /[:?#\\]/.test(target)) return;
	const parts = path.split('/').slice(0, -1);
	for (const segment of target.split('/')) {
		if (segment === '.') continue;
		if (segment === '..') {
			if (!parts.pop()) return;
			continue;
		}
		try {
			const name = decodeURIComponent(segment);
			if (!name || name.includes('\0') || /[/\\]/.test(name)) return;
			parts.push(name);
		} catch {
			return;
		}
	}
	if (
		!parts.length ||
		parts.some((name) => name.startsWith('.') || name === 'node_modules')
	)
		return;
	return `/files/${filePath(parts)}`;
}

export function resultText(data: unknown) {
	if (typeof data === 'string') return { text: data };
	if (isPlainObject(data) && typeof data.text === 'string')
		return { text: data.text, truncated: data.truncated === true };
}
