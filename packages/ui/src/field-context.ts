import { getContext, setContext } from 'svelte';

/** What a `Field` tells the control inside it, so the label, hint and error are linked without ids at the call site. */
export type FieldContext = {
	readonly labelId: string;
	readonly control: {
		id: string;
		'aria-describedby': string | undefined;
		'aria-invalid': boolean | undefined;
	};
};

const KEY = Symbol('field');

export const setField = (field: FieldContext) => setContext(KEY, field);

/** The enclosing `Field`, if any. */
export const getField = () => getContext<FieldContext | undefined>(KEY);

/** The visible Field label owns the name and id. Preserve the control's extra help and validation. */
export function fieldAttributes(
	field: FieldContext | undefined,
	props: Pick<
		import('svelte/elements').AriaAttributes,
		'aria-invalid' | 'aria-describedby' | 'aria-labelledby'
	>,
) {
	if (!field) return {};
	const control = field.control;
	return {
		id: control.id,
		'aria-labelledby': [field.labelId, props['aria-labelledby']]
			.filter(Boolean)
			.join(' '),
		'aria-describedby':
			[control['aria-describedby'], props['aria-describedby']]
				.filter(Boolean)
				.join(' ') || undefined,
		'aria-invalid': control['aria-invalid'] ?? props['aria-invalid'],
	};
}
