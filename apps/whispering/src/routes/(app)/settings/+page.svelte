<!--
	Settings: one page that scrolls, with every section on it under its own
	heading, and a list of the sections that stays in view beside them (above
	them on a narrow window). Each section is an anchor, so a fix links
	straight to it (`/settings#microphone`); `settings-sections.ts` names them.

	The list jumps to a section and marks the one being read as the page
	scrolls. One highlight sits behind the marked item and slides to the
	next. A section where dictation still needs something carries a mark.
-->
<script lang="ts">
	import { Separator } from '#lib/components/ui/separator/index.ts';
	import { cn } from '#lib/components/ui/utils.ts';
	import type { Component } from 'svelte';
	import { prefersReducedMotion } from 'svelte/motion';
	import { afterNavigate, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { getDictation } from '#lib/dictation-view.ts';
	import { showNeed } from '#lib/needs.ts';
	import {
		type SectionId,
		sectionHref,
		sectionInView,
		sectionOf,
		SETTINGS_SECTIONS,
	} from '#lib/settings-sections.ts';
	import Page from '../Page.svelte';
	import General from './General.svelte';
	import Microphone from './Microphone.svelte';
	import Output from './Output.svelte';
	import Shortcuts from './Shortcuts.svelte';
	import Storage from './Storage.svelte';
	import Transcription from './Transcription.svelte';

	/** What each section holds. A new section does not compile until it has its own. */
	const BODY: Record<SectionId, Component> = {
		transcription: Transcription,
		microphone: Microphone,
		shortcuts: Shortcuts,
		output: Output,
		storage: Storage,
		general: General,
	};

	/**
	 * How far below the top of what scrolls a section's top counts as being
	 * read, in pixels: under where a jump leaves a section (`scroll-mt-*`
	 * below), and above where the section after the shortest one then sits.
	 */
	const READING_LINE = 96;

	const dictation = getDictation();

	const marked = $derived(new Set(dictation.needs().map((need) => showNeed(need).fix.href)));

	/** The element that scrolls: `Page`'s. */
	let scroller = $state<HTMLElement>();
	let list = $state<HTMLElement>();
	const links: Partial<Record<SectionId, HTMLElement>> = $state({});
	/** The section being read; the one the address names until the page has been measured. */
	let active = $state(sectionOf(page.url.hash) ?? SETTINGS_SECTIONS[0].id);
	/** Where the highlight sits in the list: behind the active item. */
	let highlight = $state<{ x: number; y: number; width: number; height: number }>();

	/** Bring the section `id` to the top and put the keyboard in it, so Tab goes on from there. */
	function show(id: SectionId, smooth: boolean) {
		const section = document.getElementById(id);
		section?.scrollIntoView({
			behavior: smooth && !prefersReducedMotion.current ? 'smooth' : 'instant',
		});
		section?.focus({ preventScroll: true });
	}

	// Arriving at `/settings#microphone` shows that section: from another
	// page, from the pill or a fix while Settings is already open, or as the
	// window loads.
	afterNavigate(() => {
		const id = sectionOf(page.url.hash);
		if (id) show(id, false);
	});

	// The section being read follows the scrolling.
	$effect(() => {
		if (!scroller) return;
		const within = scroller;
		const read = () => {
			const { top } = within.getBoundingClientRect();
			const tops = SETTINGS_SECTIONS.map(
				({ id }) => (document.getElementById(id)?.getBoundingClientRect().top ?? 0) - top,
			);
			const atEnd = within.scrollTop + within.clientHeight >= within.scrollHeight - 1;
			active = SETTINGS_SECTIONS[sectionInView(tops, READING_LINE, atEnd)]?.id ?? active;
		};
		read();
		within.addEventListener('scroll', read, { passive: true });
		return () => within.removeEventListener('scroll', read);
	});

	// The highlight goes behind the active item, and the list keeps that item
	// in sight where it is a row too long for the window.
	$effect(() => {
		const link = links[active];
		if (!link || !list) return;
		// A mark beside an earlier item moves this one.
		void marked;
		const place = () => {
			highlight = {
				x: link.offsetLeft,
				y: link.offsetTop,
				width: link.offsetWidth,
				height: link.offsetHeight,
			};
		};
		place();
		list.scrollTo({ left: link.offsetLeft - (list.clientWidth - link.offsetWidth) / 2 });
		// The list is a column or a row, by the window's width.
		const resized = new ResizeObserver(place);
		resized.observe(list);
		return () => resized.disconnect();
	});
</script>

<svelte:head><title>Settings · Whispering</title></svelte:head>

<Page
	bind:scroller
	title="Settings"
	description="How Whispering records, transcribes and hands you the text."
	class="max-w-5xl"
>
	<Separator />
	<div class="flex flex-col gap-6 md:flex-row md:gap-10">
		<nav
			bind:this={list}
			aria-label="Settings sections"
			class="sticky top-0 z-10 flex shrink-0 gap-1 overflow-x-auto bg-background py-2 md:top-6 md:w-44 md:flex-col md:self-start"
		>
			{#if highlight}
				<span
					aria-hidden="true"
					class="pointer-events-none absolute top-0 left-0 rounded-md bg-muted transition-[translate,width,height] duration-200 ease-out motion-reduce:transition-none"
					style:translate="{highlight.x}px {highlight.y}px"
					style:width="{highlight.width}px"
					style:height="{highlight.height}px"
				></span>
			{/if}
			{#each SETTINGS_SECTIONS as section (section.id)}
				{@const href = sectionHref(section.id)}
				<a
					bind:this={links[section.id]}
					{href}
					aria-current={active === section.id ? 'location' : undefined}
					class={cn(
						'relative flex shrink-0 items-center justify-between gap-2 rounded-md px-3 py-2 text-sm transition-colors hover:bg-muted/60',
						active === section.id ? 'font-medium text-foreground' : 'text-muted-foreground',
					)}
					onclick={(event) => {
						event.preventDefault();
						replaceState(href, page.state);
						show(section.id, true);
					}}
				>
					{section.label}
					{#if marked.has(href)}
						<span class="font-semibold text-destructive" aria-hidden="true">!</span>
						<span class="sr-only">(needs attention)</span>
					{/if}
				</a>
			{/each}
		</nav>
		<div class="flex min-w-0 max-w-2xl flex-1 flex-col gap-10">
			{#each SETTINGS_SECTIONS as section (section.id)}
				{@const Body = BODY[section.id]}
				<!--
					The last section is as tall as the window, so every section
					can be scrolled to the top, where a jump leaves it: clear of
					the list above it on a narrow window.
				-->
				<section
					id={section.id}
					tabindex="-1"
					aria-labelledby="{section.id}-heading"
					class="flex scroll-mt-16 flex-col gap-4 outline-none last:min-h-[calc(100dvh-4rem)] md:scroll-mt-6"
				>
					<h2 id="{section.id}-heading" class="text-lg font-semibold">{section.label}</h2>
					<Body />
				</section>
			{/each}
		</div>
	</div>
</Page>
