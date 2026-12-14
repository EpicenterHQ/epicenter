<script lang="ts">
	import SearchIcon from '@lucide/svelte/icons/search';
	import { Command as CommandPrimitive } from 'bits-ui';
	import { cn } from '@epicenter/ui';

	let {
		ref = $bindable(null),
		class: className,
		value = $bindable(''),
		...restProps
	}: CommandPrimitive.InputProps = $props();
</script>

<div data-slot="command-input-wrapper" class="p-1 pb-0">
	<div class="flex h-(--control-height) items-center gap-2 rounded-lg border border-input/30 bg-input/30 px-(--field-padding)">
		<SearchIcon class="size-4 shrink-0 opacity-50" />
		<CommandPrimitive.Input
			bind:ref
			bind:value
			data-slot="command-input"
			class={cn(
				'w-full bg-transparent text-sm outline-hidden disabled:cursor-not-allowed disabled:opacity-50',
				className,
			)}
			{...restProps}
		/>
	</div>
</div>
