<script lang="ts">
	import { formatShortcut } from './keyboard.js';

	// A recorded shortcut is the content itself, not a redundant hint beside a command.
	let {
		keys,
		label,
	}: { keys: string; label?: never } | { label: string; keys?: never } =
		$props();
</script>

<kbd
	data-slot="kbd"
	class="bg-muted in-data-[slot=tooltip-content]:bg-background/20 in-data-[slot=tooltip-content]:text-background dark:in-data-[slot=tooltip-content]:bg-background/10 pointer-events-none inline-flex h-5 w-fit min-w-5 items-center justify-center gap-1 rounded-sm px-1 font-sans text-xs font-medium text-[color:color-mix(in_oklab,var(--muted-foreground)_80%,var(--foreground))] select-none [&_svg:not([class*='size-'])]:size-3"
	aria-hidden={label === undefined ? true : undefined}
	>{label ?? formatShortcut(keys ?? '')}</kbd
>
