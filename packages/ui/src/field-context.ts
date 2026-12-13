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
