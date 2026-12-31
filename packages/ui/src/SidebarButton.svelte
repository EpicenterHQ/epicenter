<!--
	The menu button that slides a `Sidebar` over the page. Put it where the app's header is, anywhere inside
	the Sidebar. It draws nothing while the sidebar is a column, so it is always in the markup and the
	Sidebar's own width decides whether it shows, as a Page's Back does. Its name is the Sidebar's `label`.
-->
<script lang="ts">
	import PanelLeftIcon from '@lucide/svelte/icons/panel-left';
	import { getContext } from 'svelte';

	import IconButton, { type IconButtonProps } from './IconButton.svelte';
	import { type SidebarContext, sidebarContextKey } from './sidebar-context.js';

	let {
		class: className,
	}: { /** Layout only. */ class?: IconButtonProps['class'] } = $props();
	const sidebar = getContext<SidebarContext | undefined>(sidebarContextKey);
</script>

{#if sidebar?.behind}
	<IconButton
		data-sidebar="trigger"
		data-slot="sidebar-trigger"
		variant="ghost"
		size="sm"
		class={className}
		command={{ label: sidebar.label, run: sidebar.toggle }}
		aria-haspopup="dialog"
		aria-expanded={sidebar.showing}
	>
		<PanelLeftIcon aria-hidden="true" />
	</IconButton>
{/if}
