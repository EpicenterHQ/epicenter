<script lang="ts">
	import { goto } from '$app/navigation';
	import { buttonStyles, cn, Separator, SimpleSelect } from '@epicenter/ui';
	import { type Component, onMount } from 'svelte';

	import { getDictation } from '#lib/dictation-view.ts';
	import { showNeed } from '#lib/needs.ts';
	import { recordings } from '#lib/recordings.ts';
	import {
		sectionHref,
		type SectionId,
		SETTINGS_SECTIONS,
	} from '#lib/settings-sections.ts';

	import Page from '../Page.svelte';
	import Account from './Account.svelte';
	import BrowserDictation from './BrowserDictation.svelte';
	import BrowserDictionary from './BrowserDictionary.svelte';
	import Dictation from './Dictation.svelte';
	import Dictionary from './Dictionary.svelte';
	import General from './General.svelte';
	import Microphone from './Microphone.svelte';
	import Output from './Output.svelte';
	import Shortcuts from './Shortcuts.svelte';
	import Storage from './Storage.svelte';

	/** What each section holds. A new section does not compile until it has its own. */
	const BODY: Record<SectionId, Component> = {
		dictation: recordings.desktop ? Dictation : BrowserDictation,
		dictionary: recordings.desktop ? Dictionary : BrowserDictionary,
		account: Account,
		microphone: Microphone,
		shortcuts: Shortcuts,
		output: Output,
		storage: Storage,
		general: General,
	};

	const dictation = recordings.desktop ? getDictation() : undefined;

	const marked = $derived(
		new Set(dictation?.needs().map((need) => showNeed(need).fix.href)),
	);
	const jumps = $derived([
		{ value: '', label: 'Jump to section', disabled: true },
		...SETTINGS_SECTIONS.map(({ id, label }) => ({
			value: sectionHref(id),
			label: marked.has(sectionHref(id)) ? label + ' (needs attention)' : label,
		})),
	]);

	// On cold launch the layout waits for settings before mounting the anchors.
	onMount(() => {
		const id = location.hash.slice(1);
		if (!id) return;
		const frame = requestAnimationFrame(() => {
			if (location.hash === '#' + id)
				document.getElementById(id)?.scrollIntoView({ behavior: 'instant' });
		});
		return () => cancelAnimationFrame(frame);
	});
</script>

<svelte:head><title>Settings · Whispering</title></svelte:head>

<Page
	title="Settings"
	description="Choose how Whispering turns speech into text."
	class="max-w-5xl"
>
	<Separator />
	<div class="flex flex-col gap-6 lg:flex-row lg:gap-10">
		<div class="bg-background sticky top-0 z-10 py-2 lg:hidden">
			<SimpleSelect
				label="Jump to section"
				class="w-full"
				options={jumps}
				bind:value={
					() => '',
					(href) => {
						if (href) void goto(href);
					}
				}
			/>
		</div>
		<nav
			aria-label="Settings sections"
			class="sticky top-6 hidden w-44 shrink-0 flex-col gap-1 self-start py-2 lg:flex"
		>
			{#each SETTINGS_SECTIONS as section (section.id)}
				{@const href = sectionHref(section.id)}
				<a
					{href}
					data-slot="button"
					class={cn(buttonStyles({ variant: 'ghost' }), 'justify-between')}
				>
					{section.label}
					{#if marked.has(href)}
						<span class="text-destructive font-semibold" aria-hidden="true"
							>!</span
						>
						<span class="sr-only">(needs attention)</span>
					{/if}
				</a>
			{/each}
		</nav>
		<div class="flex max-w-2xl min-w-0 flex-1 flex-col gap-10">
			{#each SETTINGS_SECTIONS as section (section.id)}
				{@const Body = BODY[section.id]}
				<!-- A jump leaves the heading clear of the list above it on a narrow window. -->
				<section
					id={section.id}
					aria-labelledby="{section.id}-heading"
					class="flex scroll-mt-16 flex-col gap-4 lg:scroll-mt-6"
				>
					<h2 id="{section.id}-heading" class="text-lg font-semibold">
						{section.label}
					</h2>
					<Body />
				</section>
			{/each}
		</div>
	</div>
</Page>
