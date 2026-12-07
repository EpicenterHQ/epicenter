<!--
	Settings: one page that scrolls, with every section on it under its own
	heading, and a list of the sections that stays in view beside them (above
	them on a narrow window). Each section is an anchor, so a fix links
	straight to it (`/settings#microphone`); `settings-sections.ts` names them.

	The list is plain links, and nothing here scrolls by script. A click on
	one is the browser's own jump to an anchor, which `Page` makes a smooth
	scroll. Arriving from elsewhere, or from the pill while Settings is
	open, is SvelteKit's: after each navigation it scrolls to the element
	the address names. A section where dictation still needs something
	carries a mark.
-->
<script lang="ts">
	import { Separator } from '#lib/components/ui/separator/index.ts';
	import type { Component } from 'svelte';
	import { getDictation } from '#lib/dictation-view.ts';
	import { showNeed } from '#lib/needs.ts';
	import { type SectionId, sectionHref, SETTINGS_SECTIONS } from '#lib/settings-sections.ts';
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

	const dictation = getDictation();

	const marked = $derived(new Set(dictation.needs().map((need) => showNeed(need).fix.href)));
</script>

<svelte:head><title>Settings · Whispering</title></svelte:head>

<Page title="Settings" description="How Whispering records, transcribes and hands you the text." class="max-w-5xl">
	<Separator />
	<div class="flex flex-col gap-6 md:flex-row md:gap-10">
		<nav
			aria-label="Settings sections"
			class="sticky top-0 z-10 flex shrink-0 gap-1 overflow-x-auto bg-background py-2 md:top-6 md:w-44 md:flex-col md:self-start"
		>
			{#each SETTINGS_SECTIONS as section (section.id)}
				{@const href = sectionHref(section.id)}
				<a
					{href}
					class="flex shrink-0 items-center justify-between gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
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
				<!-- A jump leaves the heading clear of the list above it on a narrow window. -->
				<section
					id={section.id}
					aria-labelledby="{section.id}-heading"
					class="flex scroll-mt-16 flex-col gap-4 md:scroll-mt-6"
				>
					<h2 id="{section.id}-heading" class="text-lg font-semibold">{section.label}</h2>
					<Body />
				</section>
			{/each}
		</div>
	</div>
</Page>
