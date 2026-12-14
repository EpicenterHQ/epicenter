/**
 * The fields a data file and an action's input are made of. Each is
 * a TypeBox schema, which is JSON Schema, so raw TypeBox sits beside them.
 * MCP shows the action fields available to tools. Uploads travel via HTTP.
 *
 * Every field is required unless it says `optional`, and an absent optional
 * field stays absent: nothing is filled in. The code that reads a value
 * writes its default, as `({ done = false, tags = [] })`. No helper takes a
 * JSON Schema `default`, and nothing applies one given in raw TypeBox.
 */
import {
	type TLiteral,
	type TOptional,
	type TSchema,
	type TUnion,
	Type,
} from 'typebox';
import { Value } from 'typebox/value';
import { DEFAULT_UPLOAD_BYTES, type Upload } from './upload.js';

/** Declared fields, each a TypeBox schema. */
export type Fields = Record<string, TSchema>;

/** `T` written out as one object type, without `readonly`, so an editor shows its keys. */
export type Flat<T> = { -readonly [K in keyof T]: T[K] } & {};

/** What every field helper takes: a description, and whether it may be absent. */
type Options = {
	description?: string;
	optional?: boolean;
	/** Use mcp: false on the action. */
	mcp?: never;
};

/**
 * One object whose keys are fields, as plain JSON Schema: each field under
 * `properties`, the keys a caller must give in `required` (`[]` when none
 * is), and `additionalProperties: false`. It is also the TypeBox schema
 * `Value.Check` validates with, and it survives `JSON.stringify` whole.
 */
export type ObjectSchema = {
	readonly type: 'object';
	readonly properties: Readonly<Record<string, TSchema>>;
	readonly required: string[];
	readonly additionalProperties: false;
};

/**
 * The `ObjectSchema` of `fields`. TypeBox marks an optional field with a
 * property `JSON.stringify` skips, so the one record of which keys are
 * required is `required`, written here once.
 */
export function objectSchema(fields: Record<string, TSchema>): ObjectSchema {
	const schema = Type.Object(fields, { additionalProperties: false });
	// TypeBox leaves `required` out when no key is; a reader should not have to know that.
	(schema as { required?: string[] }).required ??= [];
	return schema as unknown as ObjectSchema;
}

type Optionally<T extends TSchema, O> = O extends { optional: true }
	? TOptional<T>
	: T;

/** Whether a field may be absent from a record. */
export const isOptional = (schema: TSchema) =>
	(schema as { '~optional'?: boolean })['~optional'] === true;

/** The keys of `F` whose field may be absent. */
export type OptionalKeys<F> = {
	[K in keyof F]: F[K] extends { '~optional': true } ? K : never;
}[keyof F];

type ListOptions = Options & {
	/** The fewest items it holds. */
	min?: number;
};

function maybeOptional<T extends TSchema, O extends Options>(
	schema: T,
	options: O | undefined,
): Optionally<T, O> {
	return (options?.optional ? Type.Optional(schema) : schema) as Optionally<
		T,
		O
	>;
}

/** Metadata shared by the field helpers. */
function schemaOptions(options: Options | undefined) {
	if (options?.mcp !== undefined)
		throw new Error(
			'Set mcp: false on the action. For an upload, send its type with its bytes.',
		);
	return options?.description === undefined
		? {}
		: { description: options.description };
}

type Bounds = { min?: number; max?: number };

/** JSON Schema's `minimum` and `maximum` for the bounds given. */
function bounds(options: Bounds | undefined) {
	return {
		...(options?.min === undefined ? {} : { minimum: options.min }),
		...(options?.max === undefined ? {} : { maximum: options.max }),
	};
}

const encoded = (maxBytes: number) =>
	Type.String({
		contentEncoding: 'base64',
		maxLength: Math.ceil(maxBytes / 3) * 4,
	});

/** Only for commands that expect the original base64 string schema. */
export function legacyUploadSchema(upload: Upload, field: TSchema) {
	const options = {
		...('description' in field && typeof field.description === 'string'
			? { description: field.description }
			: {}),
		'x-epicenter-blob': true,
		'x-maxBytes': upload.maxBytes,
	};
	const bytes = encoded(upload.maxBytes);
	if (upload.kind === 'blob') return { ...bytes, ...options };
	return Type.Array(
		Type.Object(
			{ name: Type.String(), bytes },
			{ additionalProperties: false },
		),
		{ ...options, maxItems: upload.maxItems },
	);
}

export function uploadSchema(upload: Upload, config?: Options) {
	const { maxBytes } = upload;
	const data = {
		bytes: encoded(maxBytes),
		type: Type.Optional(Type.String()),
	};
	const options = {
		...schemaOptions(config),
		'x-epicenter-upload': { maxBytes },
	};
	if (upload.kind === 'blob')
		return Type.Object(data, { ...options, additionalProperties: false });
	return Type.Array(
		Type.Object(
			{ name: Type.String(), ...data },
			{ additionalProperties: false },
		),
		{
			...options,
			maxItems: upload.maxItems,
			...(upload.minItems ? { minItems: upload.minItems } : {}),
		},
	);
}

function uploadField<T extends Blob | File[], O extends Options>(
	upload: Upload,
	options: O | undefined,
) {
	if (!Number.isSafeInteger(upload.maxBytes) || upload.maxBytes < 0)
		throw new RangeError('maxBytes must be a nonnegative integer');
	const schema = Type.Unsafe<T>(uploadSchema(upload, options));
	const field = maybeOptional(schema, options);
	// Older launchers do not recognize the new upload marker. Keep the
	// argument out of their MCP tools without publishing a second annotation.
	Object.defineProperty(field, 'x-epicenter-mcp', { value: false });
	return field;
}

export const field = {
	/** Top-level anonymous upload. Only the JSON wire schema uses base64. */
	blob: <const O extends Options & { maxBytes?: number }>(options?: O) =>
		uploadField<Blob, O>(
			{ kind: 'blob', maxBytes: options?.maxBytes ?? DEFAULT_UPLOAD_BYTES },
			options,
		),

	/** Ordered named uploads. maxBytes is shared by the whole selection. */
	files: <const O extends ListOptions & { maxItems: number; maxBytes: number }>(
		options: O,
	) => {
		const { maxItems, maxBytes, min: minItems = 0 } = options;
		if (!Number.isSafeInteger(maxItems) || maxItems < 1)
			throw new RangeError('maxItems must be a positive integer');
		if (!Number.isSafeInteger(minItems) || minItems < 0 || minItems > maxItems)
			throw new RangeError('min must be an integer between zero and maxItems');
		return uploadField<File[], O>(
			{ kind: 'files', maxBytes, maxItems, minItems },
			options,
		);
	},

	/**
	 * Text. `pattern` is a regular expression the value must contain a match
	 * of, as JSON Schema reads it: `'\\S'` is not blank, and `'^[A-Z]{3}$'`
	 * anchors it to the whole value.
	 */
	text: <const O extends Options & { pattern?: string }>(options?: O) => {
		return maybeOptional(
			Type.String({
				...schemaOptions(options),
				...(options?.pattern === undefined ? {} : { pattern: options.pattern }),
			}),
			options,
		);
	},

	/** A number, at least `min` and at most `max` when they are given. */
	number: <const O extends Options & Bounds>(options?: O) => {
		return maybeOptional(
			Type.Number({ ...schemaOptions(options), ...bounds(options) }),
			options,
		);
	},

	/** A whole number, at least `min` and at most `max` when they are given. */
	integer: <const O extends Options & Bounds>(options?: O) => {
		return maybeOptional(
			Type.Integer({ ...schemaOptions(options), ...bounds(options) }),
			options,
		);
	},

	/** A moment, written RFC 3339 with an offset (`2026-11-10T22:41:05+08:00`): JSON Schema's `format: 'date-time'`. */
	datetime: <const O extends Options>(options?: O) => {
		return maybeOptional(
			Type.String({ ...schemaOptions(options), format: 'date-time' }),
			options,
		);
	},

	/** A day, written `2026-11-08`: JSON Schema's `format: 'date'`, which TypeBox checks, so `2026-13-45` is refused. */
	date: <const O extends Options>(options?: O) => {
		return maybeOptional(
			Type.String({ ...schemaOptions(options), format: 'date' }),
			options,
		);
	},

	/** One of `values`, as `field.select(['archive', 'trash'])`. */
	select: <
		const V extends readonly [string, ...string[]],
		const O extends Options,
	>(
		values: V,
		options?: O,
	) => {
		return maybeOptional(
			Type.Union(
				values.map((value) => Type.Literal(value)),
				schemaOptions(options),
			) as unknown as TUnion<{ -readonly [K in keyof V]: TLiteral<V[K]> }>,
			options,
		);
	},

	/** True or false. */
	boolean: <const O extends Options>(options?: O) => {
		return maybeOptional(Type.Boolean(schemaOptions(options)), options);
	},

	/**
	 * A list of any field: `field.list(field.select(['x', 'threads']))`.
	 * `{ min: 1 }` makes it need at least one item when it is given.
	 */
	list: <const T extends TSchema, const O extends ListOptions>(
		item: T,
		options?: O,
	) => {
		const min = options?.min ?? 0;
		return maybeOptional(
			Type.Array(item, {
				...schemaOptions(options),
				...(min > 0 ? { minItems: min } : {}),
			}),
			options,
		);
	},
};

/**
 * Why `value` does not fit `field`, named `name`: TypeBox's words after the
 * part at fault, such as `nights must be >= 1` or `meta.n must be number`.
 * A select names its choices, which TypeBox's words leave out.
 */
export function whyNot(name: string, field: TSchema, value: unknown) {
	const { anyOf } = field as { anyOf?: { const?: unknown }[] };
	if (anyOf?.every((choice) => typeof choice.const === 'string'))
		return `${name} must be one of ${anyOf.map((choice) => choice.const).join(', ')}`;
	const [error] = Value.Errors(field, value);
	const at = [name, ...(error?.instancePath.split('/').slice(1) ?? [])];
	return `${at.join('.')} ${error?.message ?? 'does not fit'}`;
}
