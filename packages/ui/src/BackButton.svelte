<!--
	Shared internal Back button used by `Head` and `Page`, keeping the chevron, label,
	and Escape shortcut identical everywhere.
-->
<script lang="ts">
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import Button from './Button.svelte';

	let { back, label = 'Back' }: {
		back: string | (() => void);
		label?: string;
	} = $props();
</script>

<Button
	showShortcut={false}
	variant="plain"
	shortcut="Esc"
	href={typeof back === 'string' ? back : undefined}
	onclick={typeof back === 'function' ? back : undefined}
>
	<ChevronLeftIcon aria-hidden="true" />{label}
</Button>
