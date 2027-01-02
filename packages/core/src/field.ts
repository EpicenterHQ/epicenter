/**
 * The fields a data file and an action's input are made of. Each is
 * a TypeBox schema, which is JSON Schema, so raw TypeBox sits beside them.
 * MCP shows the action fields available to tools. Uploads travel via HTTP.
 *
 * Every field is required unless wrapped in `Type.Optional`, and an absent optional
 * field stays absent: nothing is filled in. The code that reads a value
 * writes its default, as `({ done = false, tags = [] })`. No helper takes a
 * JSON Schema `default`, and nothing applies one given in raw TypeBox.
 */
import { type TLiteral, type TSchema, type TUnion, Type } from 'typebox';
import { Value } from 'typebox/value';

/** Declared fields, each a TypeBox schema. */
export type Fields = Record<string, TSchema>;

/** `T` written out as one object type, without `readonly`, so an editor shows its keys. */
export type Flat<T> = { -readonly [K in keyof T]: T[K] } & {};

type Options = { description?: string };

/** Serialized command listing. Unlike a native TypeBox object it always lists required keys. */
export type ObjectSchema = {
	readonly type: 'object';
	readonly properties: Readonly<Record<string, TSchema>>;
	readonly required: string[];
	readonly additionalProperties?: boolean | TSchema;
};

// Check variables and JavaScript callers too. TypeBox preserves arbitrary
// metadata, so a misspelled limit would otherwise look like a real constraint.
function schemaOptions(
	keywords: Options = {},
	allowed: readonly string[] = [],
) {
	for (const key of Object.keys(keywords)) {
		if (key !== 'description' && !allowed.includes(key))
			throw new TypeError(
				`Unsupported field option "${key}". Use a supported JSON Schema keyword or a TypeBox schema.`,
			);
	}
	return keywords;
}

type Bounds = { minimum?: number; maximum?: number };
const numeric = ['minimum', 'maximum'];
const counts = ['minItems', 'maxItems'];
type Size = { minItems?: number; maxItems?: number };

export const DEFAULT_UPLOAD_BYTES = 16 * 1024 * 1024;

export type Upload = TSchema & {
	'x-epicenter-blob': true;
	'x-maxBytes'?: number;
} & (
		{ type: 'object' } | { type: 'array'; maxItems: number; minItems?: number }
	);

export function isUploadField(value: unknown): value is Upload {
	return (
		typeof value === 'object' &&
		value !== null &&
		'x-epicenter-blob' in value &&
		value['x-epicenter-blob'] === true
	);
}

function uploadOptions(
	options: Options & { maxBytes?: number },
	files = false,
) {
	const { maxBytes = DEFAULT_UPLOAD_BYTES, ...rest } = options;
	if (!Number.isSafeInteger(maxBytes) || maxBytes < 0)
		throw new RangeError('maxBytes must be a nonnegative integer');
	return {
		...schemaOptions(rest, files ? counts : []),
		'x-epicenter-blob': true,
		'x-maxBytes': maxBytes,
	};
}

export const field = {
	/** Top-level anonymous upload. Serve checks the actual Blob after parsing. */
	blob: (options?: Options & { maxBytes?: number }) =>
		Type.Unsafe<Blob>({
			type: 'object',
			...uploadOptions(options ?? {}),
		}),

	/** Ordered named uploads. maxBytes is shared by the whole selection. */
	files: (
		options: Options & {
			minItems?: number;
			maxItems: number;
			maxBytes: number;
		},
	) => {
		if (!Number.isSafeInteger(options.maxItems) || options.maxItems < 1)
			throw new RangeError('maxItems must be a positive integer');
		const min = options.minItems ?? 0;
		if (!Number.isSafeInteger(min) || min < 0 || min > options.maxItems)
			throw new RangeError(
				'minItems must be an integer between zero and maxItems',
			);
		return Type.Unsafe<File[]>(
			Type.Array(Type.Object({}), uploadOptions(options, true)),
		);
	},

	/**
	 * Text. `pattern` is a regular expression the value must contain a match
	 * of, as JSON Schema reads it: `'\\S'` is not blank, and `'^[A-Z]{3}$'`
	 * anchors it to the whole value.
	 */
	text: (
		options?: Options & {
			pattern?: string;
			minLength?: number;
			maxLength?: number;
		},
	) =>
		Type.String(schemaOptions(options, ['pattern', 'minLength', 'maxLength'])),
	number: (options?: Options & Bounds) =>
		Type.Number(schemaOptions(options, numeric)),
	integer: (options?: Options & Bounds) =>
		Type.Integer(schemaOptions(options, numeric)),
	/** A moment with an offset, in RFC 3339 format. */
	datetime: (options?: Options) =>
		Type.String({ ...schemaOptions(options), format: 'date-time' }),
	/** A calendar day, such as 2026-11-08. */
	date: (options?: Options) =>
		Type.String({ ...schemaOptions(options), format: 'date' }),

	/** One of `values`, as `field.select(['archive', 'trash'])`. */
	select: <const V extends readonly [string, ...string[]]>(
		values: V,
		options?: Options,
	) => {
		return Type.Union(
			values.map((value) => Type.Literal(value)),
			schemaOptions(options),
		) as unknown as TUnion<{ -readonly [K in keyof V]: TLiteral<V[K]> }>;
	},

	boolean: (options?: Options) => Type.Boolean(schemaOptions(options)),
	list: <const T extends TSchema>(item: T, options?: Options & Size) =>
		Type.Array(item, schemaOptions(options, counts)),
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
