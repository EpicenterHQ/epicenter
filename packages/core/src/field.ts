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

/** Declared fields, each a TypeBox schema. */
export type Fields = Record<string, TSchema>;

/** `T` written out as one object type, without `readonly`, so an editor shows its keys. */
export type Flat<T> = { -readonly [K in keyof T]: T[K] } & {};

/** What every field helper takes: a description, and whether it may be absent. */
type Options<O extends boolean = boolean> = {
	description?: string;
	optional?: O;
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

/** Whether a field may be absent from a record. */
export const isOptional = (schema: TSchema) =>
	(schema as { '~optional'?: boolean })['~optional'] === true;

/** The keys of `F` whose field may be absent. */
export type OptionalKeys<F> = {
	[K in keyof F]: F[K] extends { '~optional': true } ? K : never;
}[keyof F];

function maybeOptional<T extends TSchema, O extends boolean>(
	schema: T,
	options?: Options<O>,
): O extends true ? TOptional<T> : T {
	return (options?.optional ? Type.Optional(schema) : schema) as O extends true
		? TOptional<T>
		: T;
}

// Check variables and JavaScript callers too. TypeBox preserves arbitrary
// metadata, so a misspelled limit would otherwise look like a real constraint.
function schemaOptions(
	{ optional: _optional, ...keywords }: Options = {},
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
		| { type: 'object' }
		| { type: 'array'; maxItems: number; minItems?: number }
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
	blob: <O extends boolean = false>(
		options?: Options<O> & { maxBytes?: number },
	) =>
		maybeOptional(
			Type.Unsafe<Blob>({
				type: 'object',
				...uploadOptions(options ?? {}),
			}),
			options,
		),

	/** Ordered named uploads. maxBytes is shared by the whole selection. */
	files: <O extends boolean = false>(
		options: Options<O> & {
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
		return maybeOptional(
			Type.Unsafe<File[]>(
				Type.Array(Type.Object({}), uploadOptions(options, true)),
			),
			options,
		);
	},

	/**
	 * Text. `pattern` is a regular expression the value must contain a match
	 * of, as JSON Schema reads it: `'\\S'` is not blank, and `'^[A-Z]{3}$'`
	 * anchors it to the whole value.
	 */
	text: <O extends boolean = false>(
		options?: Options<O> & {
			pattern?: string;
			minLength?: number;
			maxLength?: number;
		},
	) =>
		maybeOptional(
			Type.String(
				schemaOptions(options, ['pattern', 'minLength', 'maxLength']),
			),
			options,
		),
	number: <O extends boolean = false>(options?: Options<O> & Bounds) =>
		maybeOptional(Type.Number(schemaOptions(options, numeric)), options),
	integer: <O extends boolean = false>(options?: Options<O> & Bounds) =>
		maybeOptional(Type.Integer(schemaOptions(options, numeric)), options),
	/** A moment with an offset, in RFC 3339 format. */
	datetime: <O extends boolean = false>(options?: Options<O>) =>
		maybeOptional(
			Type.String({ ...schemaOptions(options), format: 'date-time' }),
			options,
		),
	/** A calendar day, such as 2026-11-08. */
	date: <O extends boolean = false>(options?: Options<O>) =>
		maybeOptional(
			Type.String({ ...schemaOptions(options), format: 'date' }),
			options,
		),

	/** One of `values`, as `field.select(['archive', 'trash'])`. */
	select: <
		const V extends readonly [string, ...string[]],
		O extends boolean = false,
	>(
		values: V,
		options?: Options<O>,
	) => {
		return maybeOptional(
			Type.Union(
				values.map((value) => Type.Literal(value)),
				schemaOptions(options),
			) as unknown as TUnion<{ -readonly [K in keyof V]: TLiteral<V[K]> }>,
			options,
		);
	},

	boolean: <O extends boolean = false>(options?: Options<O>) =>
		maybeOptional(Type.Boolean(schemaOptions(options)), options),
	list: <const T extends TSchema, O extends boolean = false>(
		item: T,
		options?: Options<O> & Size,
	) => maybeOptional(Type.Array(item, schemaOptions(options, counts)), options),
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
