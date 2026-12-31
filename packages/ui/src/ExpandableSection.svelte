<script lang="ts">
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import type { Snippet } from 'svelte';

	import Button from './NativeButton.svelte';

	let {
		title,
		detail,
		end,
		framed = true,
		level = 2,
		open = $bindable(false),
		children,
	}: {
		/** Text or inline content for the button that opens the section. */
		title: string | Snippet;
		detail?: string | Snippet;
		/** An independent action beside the button, available even when closed. */
		end?: Snippet;
		/** Keep a boundary around bulk actions. Pass false for an in-flow list. */
		framed?: boolean;
		/** Heading depth within the containing page. */
		level?: 1 | 2 | 3 | 4 | 5 | 6;
		open?: boolean;
		/** Mounted only while open. Keep any lasting state in the caller. */
		children: Snippet;
	} = $props();

	const id = $props.id();
	let trigger = $state<HTMLElement | null>(null);

	// A caller can remove a focused action or collapse the body from outside.
	// Browsers do not all dispatch blur when the focused element is removed.
	function rememberFocus(root: HTMLElement) {
		let last: Element | null = null;
		const observer = new MutationObserver(() => {
			if (!last || last.isConnected) return;
			last = null;
			if (document.activeElement === document.body)
				trigger?.focus({ preventScroll: true });
		});
		function entered(event: FocusEvent) {
			last = event.target instanceof Element ? event.target : null;
		}
		function left(event: FocusEvent) {
			const previous = event.target;
			queueMicrotask(() => {
				if (last === previous && last?.isConnected) last = null;
			});
		}
		root.addEventListener('focusin', entered);
		root.addEventListener('focusout', left);
		observer.observe(root, { childList: true, subtree: true });
		return () => {
			root.removeEventListener('focusin', entered);
			root.removeEventListener('focusout', left);
			observer.disconnect();
		};
	}
</script>

<div
	data-slot="expandable-section"
	class="expandable"
	class:unframed={!framed}
	data-open={open ? '' : undefined}
	{@attach rememberFocus}
>
	<div class="expandable-head">
		<svelte:element this={`h${level}`} class="min-w-0 flex-1">
			<Button
				variant="ghost"
				class={[
					'expandable-toggle h-auto w-full justify-start gap-3 text-left whitespace-normal',
					framed ? 'px-4' : 'px-0',
				]}
				bind:ref={trigger}
				aria-expanded={open}
				aria-controls={id}
				onclick={() => (open = !open)}
			>
				<span class="section-title min-w-0 flex-1 [overflow-wrap:anywhere]">
					<span class="block"
						>{#if typeof title === 'string'}{title}{:else}{@render title()}{/if}</span
					>
					{#if detail !== undefined}
						<span class="type-meta block font-normal"
							>{#if typeof detail === 'string'}{detail}{:else}{@render detail()}{/if}</span
						>
					{/if}
				</span>
				<ChevronRight aria-hidden="true" class="disclosure-arrow" />
			</Button>
		</svelte:element>
		{#if end}<div class="expandable-end">{@render end()}</div>{/if}
	</div>
	<div {id} hidden={!open}>
		{#if open}{@render children()}{/if}
	</div>
</div>
