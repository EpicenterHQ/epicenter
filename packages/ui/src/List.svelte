<script lang="ts">
	import { setContext } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';

	import {
		type ListContext,
		listContextKey,
		type ListVariant,
	} from './list-context.js';
	import {
		createRovingFocus,
		type RovingFocus,
	} from './roving-focus.svelte.js';

	let {
		focus = createRovingFocus(),
		label,
		variant = 'default',
		density,
		narrow,
		children,
		...attrs
	}: Omit<HTMLAttributes<HTMLUListElement>, 'class'> & {
		focus?: RovingFocus;
		label?: string;
		variant?: ListVariant;
		density?: 'roomy';
		narrow?: 'under' | 'wrap';
	} = $props();

	setContext<ListContext>(listContextKey, {
		get focus() {
			return focus;
		},
		get variant() {
			return variant;
		},
	});
</script>

<ul
	{...attrs}
	{@attach focus.container}
	data-slot="list"
	data-density={density}
	data-narrow={variant === 'table' && narrow === 'wrap' ? 'wrap' : undefined}
	data-variant={variant === 'default' ? undefined : variant}
	aria-label={label}
	class="list"
>
	{@render children?.()}
</ul>
