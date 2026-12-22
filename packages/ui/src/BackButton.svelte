<!--
	Shared internal Back button used by `Head` and `Page`, keeping the chevron, label,
	and Escape shortcut identical everywhere.
-->
<script lang="ts">
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';

	import Button from './Button.svelte';
	import { useKeyboard } from './keyboard.svelte.js';

	let {
		back,
		label = 'Back',
	}: {
		back: string | (() => void);
		label?: string;
	} = $props();
	let link = $state<HTMLButtonElement | HTMLAnchorElement | null>(null);
	// Panes hides the chevron at desktop widths. The enclosing screen still owns Back.
	useKeyboard(
		{ Esc: () => link?.click() },
		{
			lane: 'collection',
			when: () =>
				!!link?.isConnected && !link.closest('[inert], [aria-hidden="true"]'),
			describe: () => label,
		},
	);
</script>

<Button
	showShortcut={false}
	variant="ghost"
	bind:ref={link}
	aria-keyshortcuts="Escape"
	href={typeof back === 'string' ? back : undefined}
	onclick={typeof back === 'function' ? back : undefined}
>
	<ChevronLeftIcon aria-hidden="true" />{label}
</Button>
