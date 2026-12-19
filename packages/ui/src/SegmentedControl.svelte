<!--
	A single choice such as Emails or Senders. Choosing the selected side again
	sets it again, so a binding can take that as "back to the top of this view". `label` names the switch
	for a screen reader; `item` draws an option's contents, such as a label and a count, instead of its
	label. `class` lays the switch out.
-->
<script lang="ts" generics="Option extends { value: string; label: string }">
	import { ToggleGroup } from 'bits-ui';
	import type { Snippet } from 'svelte';
	import { cn } from './utils.js';

	let {
		label,
		options,
		value = $bindable(''),
		item,
		class: className,
	}: {
		label: string;
		options: readonly Option[];
		/** @deprecated Both legacy choices now render the stock outline group. */
		variant?: 'fill' | 'underline';
		value?: string;
		item?: Snippet<[Option]>;
		class?: string;
	} = $props();
</script>

<ToggleGroup.Root
	type="single"
	orientation="horizontal"
	data-slot="toggle-group"
	data-variant="outline"
	data-size="default"
	data-spacing="0"
	style="--gap: 0"
	aria-label={label}
	bind:value={() => value, (next) => { value = next || value; }}
	class={cn("rounded-md data-[spacing=0]:data-[variant=outline]:shadow-xs group/toggle-group flex w-fit flex-row items-center gap-[--spacing(var(--gap))] data-vertical:flex-col data-vertical:items-stretch", className)}
>
	{#each options as option (option.value)}
		<ToggleGroup.Item
			data-slot="toggle-group-item"
			data-variant="outline"
			data-size="default"
			data-spacing="0"
			value={option.value}
			class="hover:text-foreground aria-pressed:bg-muted focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive gap-1 rounded-md text-sm font-medium transition-[color,box-shadow] [&_svg:not([class*='size-'])]:size-4 group/toggle inline-flex items-center justify-center whitespace-nowrap outline-none hover:bg-muted focus-visible:ring-[3px] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 border-input hover:bg-muted border bg-transparent shadow-xs h-9 min-w-9 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 data-[state=on]:bg-muted group-data-[spacing=0]/toggle-group:rounded-none group-data-[spacing=0]/toggle-group:px-2 group-data-[spacing=0]/toggle-group:shadow-none group-data-[spacing=0]/toggle-group:has-data-[icon=inline-end]:pr-1.5 group-data-[spacing=0]/toggle-group:has-data-[icon=inline-start]:pl-1.5 group-data-horizontal/toggle-group:data-[spacing=0]:first:rounded-l-md group-data-vertical/toggle-group:data-[spacing=0]:first:rounded-t-md group-data-horizontal/toggle-group:data-[spacing=0]:last:rounded-r-md group-data-vertical/toggle-group:data-[spacing=0]:last:rounded-b-md shrink-0 focus:z-10 focus-visible:z-10 group-data-horizontal/toggle-group:data-[spacing=0]:data-[variant=outline]:border-l-0 group-data-vertical/toggle-group:data-[spacing=0]:data-[variant=outline]:border-t-0 group-data-horizontal/toggle-group:data-[spacing=0]:data-[variant=outline]:first:border-l group-data-vertical/toggle-group:data-[spacing=0]:data-[variant=outline]:first:border-t"
		>
			{#if item}{@render item(option)}{:else}{option.label}{/if}
		</ToggleGroup.Item>
	{/each}
</ToggleGroup.Root>
