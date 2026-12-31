<!--
	Shared internal Back button used by `Head` and `Page`, keeping the chevron, label,
	and Escape shortcut identical everywhere.
-->
<script lang="ts">
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';

	import { buttonStyles } from './button-styles.js';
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

{#snippet content()}<ChevronLeftIcon aria-hidden="true" />{label}{/snippet}
{#if typeof back === 'string'}
	<a
		bind:this={link}
		href={back}
		class={buttonStyles({ variant: 'ghost' })}
		aria-keyshortcuts="Escape"
	>
		{@render content()}
	</a>
{:else}
	<button
		bind:this={link}
		type="button"
		onclick={back}
		class={buttonStyles({ variant: 'ghost' })}
		aria-keyshortcuts="Escape"
	>
		{@render content()}
	</button>
{/if}
