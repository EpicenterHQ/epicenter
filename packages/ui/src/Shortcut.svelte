<script lang="ts">
	import { formatShortcut } from './keyboard.js';

	// A recorded shortcut is the content itself, not a redundant hint beside a command.
	let { keys, label }: { keys: string; label?: never } | { label: string; keys?: never } = $props();
</script>

<kbd data-slot="kbd" class="bg-muted text-[color:color-mix(in_oklab,var(--muted-foreground)_80%,var(--foreground))] in-data-[slot=tooltip-content]:bg-background/20 in-data-[slot=tooltip-content]:text-background dark:in-data-[slot=tooltip-content]:bg-background/10 h-5 w-fit min-w-5 gap-1 rounded-sm px-1 font-sans text-xs font-medium [&_svg:not([class*='size-'])]:size-3 pointer-events-none inline-flex items-center justify-center select-none" aria-hidden={label === undefined ? true : undefined}>{label ?? formatShortcut(keys ?? "")}</kbd>
