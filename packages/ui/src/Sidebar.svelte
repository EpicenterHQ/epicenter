<!--
	The level above a screen: Mail's views, Codex's areas. One behaviour: a `<nav>` column on the left when
	there is room, and a sheet that slides over the window from a `SidebarButton` when there is not. What is
	beside it is the children, and is anything: a `Panes`, or an app's own layout. Neither knows the other.

	`nav` is what it holds, usually `List variant="menu"` groups of `Row`s under the app's name; it scrolls. `foot` stays
	pinned under it. `label` names the region and the button. The column is 16rem wide unless
	`--sidebar-width` says otherwise, and shows once the Sidebar itself is 64rem wide.

	Narrower, it is a modal dialog: the page behind is out of reach, Tab stays inside, and Escape or a tap on
	the dark part closes it and puts focus back on the button. Opening puts focus on the place you are in, the
	`aria-current` one. Following a link in this tab closes it and moves focus to the first List beside the
	sidebar, at its one Tab stop, so the next key is the list's and Enter cannot open the sidebar again; a row
	that is a button calls the `close` that `nav` is handed. It keeps clear of the notch, the home indicator and the left inset.
-->
<script lang="ts">
	import { setContext, type Snippet, tick } from 'svelte';

	import { isPlainClick } from './route.js';
	import { type SidebarContext, sidebarContextKey } from './sidebar-context.js';
	import SidebarSheetScope from './SidebarSheetScope.svelte';

	let {
		label,
		columnFrom = 64,
		nav,
		foot,
		children,
	}: {
		/** What the sidebar holds, for the button and a screen reader: "Views and accounts". */
		label: string;
		/** Width in rem at which the sidebar sits as a column beside the page (default 64rem). */
		columnFrom?: number;
		/** What it holds. A row that is a button, not a link, calls `close` once it has picked a place. */
		nav: Snippet<[close: () => void]>;
		/** What stays pinned under it. */
		foot?: Snippet;
		/** What is beside it. */
		children?: Snippet;
	} = $props();

	// A column from `columnFrom` rem of its own width, as Panes switches by its own. Unmeasured, neither form is drawn,
	// so what it holds is never built twice.
	let width = $state<number>();
	const column = $derived(
		width === undefined
			? undefined
			: width >=
					columnFrom *
						parseFloat(getComputedStyle(document.documentElement).fontSize),
	);
	let dialog = $state<HTMLDialogElement | null>(null);
	let beside = $state<HTMLElement | null>(null);
	let showing = $state(false);

	setContext<SidebarContext>(sidebarContextKey, {
		get label() {
			return label;
		},
		get behind() {
			return column === false;
		},
		get showing() {
			return showing && column === false;
		},
		toggle() {
			if (!dialog) return;
			if (dialog.open) {
				dismiss();
				return;
			}
			dialog.showModal();
			showing = true;
			// The dialog focuses its first Tab stop; the place you are in is the better start.
			dialog.querySelector<HTMLElement>('[aria-current]')?.focus();
		},
	});

	function dismiss() {
		showing = false;
		dialog?.close();
	}

	// A place was picked. Closing alone would put focus back on the button.
	async function close() {
		if (!dialog?.open) return;
		dismiss();
		await tick();
		if (dialog?.open) return;
		const region = beside;
		if (!region) return;
		region.focus();
		// The list beside takes it at its one Tab stop, so the next key moves its cursor and Enter opens a row.
		// The new place's rows may come later: an empty list takes focus when they arrive, and a row of the old
		// place that leaves with focus hands it to the new rows. Once focus goes anywhere else, it is left there.
		let placed: HTMLElement | undefined;
		const toList = () => {
			const active = document.activeElement;
			if (active !== region && active !== document.body && active !== placed)
				return watch.disconnect();
			if (active === placed) return;
			placed = [
				...region.querySelectorAll<HTMLElement>(
					'[data-slot="list"] .row-button',
				),
			].find((button) => button.tabIndex >= 0);
			placed?.focus();
		};
		const watch = new MutationObserver(toList);
		toList();
		watch.observe(region, { childList: true, subtree: true });
		setTimeout(() => watch.disconnect(), 3000);
	}
</script>

{#snippet content()}
	<nav
		data-sidebar="sidebar"
		data-slot="sidebar-inner"
		class="sidebar-nav bg-sidebar text-sidebar-foreground flex h-full flex-col"
		aria-label={label}
	>
		<div
			data-sidebar="content"
			data-slot="sidebar-content"
			class="no-scrollbar flex min-h-0 flex-1 flex-col gap-2 overflow-auto overscroll-contain p-2 group-data-[collapsible=icon]:overflow-hidden"
		>
			{@render nav(close)}
		</div>
		{#if foot}<div
				data-sidebar="footer"
				data-slot="sidebar-footer"
				class="flex flex-col gap-2 p-2"
			>
				{@render foot()}
			</div>{/if}
	</nav>
{/snippet}

<div data-slot="sidebar" class="sidebar" bind:clientWidth={width}>
	{#if column}
		{@render content()}
	{:else if column === false}
		<!-- The sheet is the dialog's whole box, so a tap beside it lands on the backdrop and goes no further. -->
		<dialog
			bind:this={dialog}
			class="sidebar-sheet"
			aria-label={label}
			oncancel={(event) => {
				if (!event.defaultPrevented) showing = false;
			}}
			onclose={(event) => {
				// The queued close can arrive after a new sheet has opened.
				if (event.currentTarget === dialog && !dialog.open) showing = false;
			}}
			onmousedown={(event) => {
				// A press on the dark part would move focus to the page before the click closes the sheet, and the
				// dialog gives focus back to the button only while it still holds it.
				if (event.target === event.currentTarget) event.preventDefault();
			}}
			onclick={(event) => {
				const box = event.currentTarget.getBoundingClientRect();
				const outside =
					event.clientX < box.left ||
					event.clientX > box.right ||
					event.clientY < box.top ||
					event.clientY > box.bottom;
				if (event.target === event.currentTarget && outside) dismiss();
				else if (
					isPlainClick(event) &&
					event.target instanceof Element &&
					event.target.closest('a[href]')
				)
					void close();
			}}
		>
			<SidebarSheetScope active={showing}>{@render content()}</SidebarSheetScope
			>
		</dialog>
	{/if}
	<!-- Takes focus after a place is picked. -->
	<div class="sidebar-beside" tabindex="-1" bind:this={beside}>
		{@render children?.()}
	</div>
</div>
