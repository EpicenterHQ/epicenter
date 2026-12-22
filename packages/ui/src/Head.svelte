<!--
	The strip across the top of a pane: Back or the menu button, a title with a line under it, buttons at the
	end, and an optional second row of tools across the full width. It is the app's own strip (its mark and
	name) at the top of a list, or the opened thing's (Back, a title, its buttons) above a Thread, a Feed, an email
	frame or anything else that scrolls itself. A Page's own title scrolls with the page instead: a pane has
	a Head or a Page title, never both.

	`back` is drawn as a Page's Back and follows the same rule: hidden in the open pane while Panes shows the
	panes side by side, shown everywhere else. `start` is what comes first when there is no Back, such as a
	`SidebarButton`. `title` in words is a one-line heading; a snippet is drawn as given, for an app's own
	mark and name (its `h1`) or words that need their own markup. `about` makes the title, in words, a
	button that opens it as a panel named by the title.

	It sticks to the top of whatever scrolls it, and tells that scroller to stop rows just below it, so
	stepping through a list with the arrow keys never hides a row behind the strip.
-->
<script lang="ts">
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import { onMount, type Snippet } from 'svelte';

	import BackButton from './BackButton.svelte';
	import { defaultKeyboard } from './keyboard.js';
	import * as Popover from './popover.js';

	onMount(defaultKeyboard.listen);

	let {
		title,
		meta,
		back,
		backLabel = 'Back',
		about,
		end,
		under,
		start,
	}: {
		/** The title: words become a one-line heading; a snippet is drawn as given. */
		title: string | Snippet;
		/** The line under the title: who and when, a project and its branch. A snippet when it holds a pill or an icon. */
		meta?: string | Snippet;
		/** Where Back goes: a link, or what to do. */
		back?: string | (() => void);
		/** Words on the Back button (defaults to `'Back'`, or the parent place such as `'Areas'`). */
		backLabel?: string;
		/** A panel the title opens, such as what is known about a chat. Needs the title in words. */
		about?: Snippet;
		/** Buttons at the end. */
		end?: Snippet;
		/** A second row across the full width: a search box, filters, steps between messages. */
		under?: Snippet;
		/** What comes first when there is no Back, such as the SidebarButton. */
		start?: Snippet;
	} = $props();

	/**
	 * Sets the nearest scrolling ancestor's `scroll-padding-top` to this strip's height while it is
	 * mounted, so what scrolls into view (a row the arrow keys reached, a focused field) stops below it.
	 */
	function keepRowsClear(node: HTMLElement) {
		let scroller = node.parentElement;
		while (
			scroller &&
			!/auto|scroll/.test(getComputedStyle(scroller).overflowY)
		)
			scroller = scroller.parentElement;
		const target = scroller ?? document.documentElement;
		const observer = new ResizeObserver(() => {
			target.style.scrollPaddingTop = `${node.offsetHeight}px`;
		});
		observer.observe(node);
		return () => {
			observer.disconnect();
			target.style.scrollPaddingTop = '';
		};
	}
</script>

<header data-slot="head" class="head" {@attach keepRowsClear}>
	<div class="head-row">
		{#if back !== undefined}
			<!-- A wrapper, as a Page's is, so Panes can hide it: the Button's own display is a utility, which wins. -->
			<div class="head-back">
				<BackButton {back} label={backLabel} />
			</div>
		{:else}
			{@render start?.()}
		{/if}
		<div class="head-heading">
			{#if about && typeof title === 'string'}
				<h2 class="head-title type-heading">
					<Popover.Root>
						<Popover.Trigger>
							{#snippet child({ props })}
								<button {...props} type="button" class="head-title-button">
									<span class="head-title-text">{title}</span><ChevronDownIcon
										aria-hidden="true"
										class="head-title-arrow"
									/>
								</button>
							{/snippet}
						</Popover.Trigger>
						<Popover.Content aria-label={title}>
							{@render about()}
						</Popover.Content>
					</Popover.Root>
				</h2>
			{:else if typeof title === 'string'}
				<h2 class="head-title type-heading">{title}</h2>
			{:else}
				<div class="head-title head-own">{@render title()}</div>
			{/if}
			{#if meta !== undefined}
				<p class="head-meta type-meta">
					{#if typeof meta === 'string'}{meta}{:else}{@render meta()}{/if}
				</p>
			{/if}
		</div>
		{#if end}<div class="head-end">{@render end()}</div>{/if}
	</div>
	{#if under}<div class="head-under">{@render under()}</div>{/if}
</header>
