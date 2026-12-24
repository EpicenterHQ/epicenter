<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { type Command, Palette, Shortcut, useKeyboard } from '@epicenter/ui';

	import { recordingCommands } from '#lib/actions.ts';
	import { commands as native } from '#lib/bindings.gen.ts';
	import { getDictation } from '#lib/dictation-view.ts';
	import { copies } from '#lib/feedback.ts';
	import { sectionHref, SETTINGS_SECTIONS } from '#lib/settings-sections.ts';

	import { DEV_PAGES, MAIN_PAGES } from './navigation';

	const destinations = [
		...MAIN_PAGES,
		...DEV_PAGES,
		...SETTINGS_SECTIONS.map(({ id, label }) => ({
			label,
			href: sectionHref(id),
		})),
	].map(({ label, href }) => ({
		id: href,
		href,
		title: label,
		searchText:
			href === sectionHref('dictation')
				? 'Settings Dictation Transcription Model Cleanup Clean up Shared preferences'
				: href.includes('#')
					? `Settings ${label}`
					: label,
	}));

	let {
		local = [],
		scope = '',
		onopening,
	}: {
		local?: Command[];
		scope?: string;
		onopening?: () => void;
	} = $props();

	const dictation = getDictation();
	const microphone = $derived(dictation.microphone());
	const kind = $derived(microphone.kind);
	const id = $derived(
		microphone.kind === 'listening' ? microphone.id : undefined,
	);
	const recorder = $derived(
		recordingCommands(microphone, native.microphonePress),
	);
	const commands = $derived([
		...local,
		...Object.values(recorder),
		copies.latest,
	]);

	let open = $state(false);
	useKeyboard({
		'mod+k': () => {
			if (!open) onopening?.();
			open = true;
		},
	});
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
			<Shortcut label={dictation.shortcut()} />
		{/if}
	{/snippet}
</Palette>
