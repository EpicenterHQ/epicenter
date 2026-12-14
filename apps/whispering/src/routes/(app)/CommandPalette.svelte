<script lang="ts">
	import { recordingCommands } from '#lib/actions.ts';
	import { Palette, useKeyboard, type Command } from '@epicenter/ui';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { copies } from '#lib/feedback.ts';
	import { createQuery } from '@tanstack/svelte-query';
	import { recordingsQueries } from '#lib/queries.ts';
	import { commands as native } from '#lib/bindings.gen.ts';
	import { getDictation } from '#lib/dictation-view.ts';
	import { sectionHref, SETTINGS_SECTIONS } from '#lib/settings-sections.ts';
	import { DEV_PAGES, MAIN_PAGES, SETTINGS_PAGE } from './navigation';

	const destinations = [
		...MAIN_PAGES, SETTINGS_PAGE, ...DEV_PAGES,
		...SETTINGS_SECTIONS.map(({ id, label }) => ({
			label, href: sectionHref(id),
		})),
	].map(({ label, href }) => ({
		id: href, href, title: label,
		searchText: href.includes('#') ? `Settings ${label}` : label,
	}));

	let { local = [], scope = '', onopening }: {
		local?: Command[];
		scope?: string;
		onopening?: () => void;
	} = $props();

	const list = createQuery(() => recordingsQueries.list());
	const dictation = getDictation();
	const microphone = $derived(dictation.microphone());
	const kind = $derived(microphone.kind);
	const id = $derived(microphone.kind === 'listening' ? microphone.id : undefined);
	const recorder = $derived(recordingCommands(microphone, native.microphonePress));
	const commands = $derived([...local, ...Object.values(recorder), copies.latest(list.data?.at(-1))]);

	let open = $state(false);
	useKeyboard({ 'mod+k': () => {
		if (!open) onopening?.();
		open = true;
	} });
</script>

<Palette
	bind:open
	label="Search pages and commands"
	shortcut="mod+k"
	group="Pages"
	{destinations}
	{commands}
	scope={JSON.stringify([page.url.pathname, kind, id, scope])}
	onselect={({ href }) => void goto(href)}
>
	{#snippet commandCorner(command)}
		{#if (command.id === 'start' || command.id === 'stop') && dictation.shortcut()}
			<kbd aria-hidden="true">{dictation.shortcut()}</kbd>
		{/if}
	{/snippet}
</Palette>
