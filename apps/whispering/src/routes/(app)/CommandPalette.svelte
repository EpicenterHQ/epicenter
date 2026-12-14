<script lang="ts">
	import { Palette, useKeyboard, type Command } from '@epicenter/ui';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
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

	let { local = [], scope = '' }: { local?: Command[]; scope?: string } = $props();

	async function copyLatest() {
		const { error } = await native.recordingCopyLatest();
		if (error) toast.error('Could not copy the latest transcript', { description: error });
		else toast.success('Copied');
	}

	const dictation = getDictation();
	const microphone = $derived(dictation.microphone());
	const kind = $derived(microphone.kind);
	const id = $derived(microphone.kind === 'listening' ? microphone.id : undefined);
	const commands = $derived.by(() => {
		const items: Command[] = [...local];
		if (kind === 'idle') {
			items.push({ id: 'start', label: 'Start recording', run: () => native.microphonePress({ kind: 'start' }) });
		} else if (id) {
			const target = id;
			items.push(
				{ id: 'stop', label: 'Stop recording', run: () => native.microphonePress({ kind: 'stop', id: target }) },
				{ id: 'cancel', label: 'Cancel recording', shortcut: 'Esc', run: () => native.microphonePress({ kind: 'cancel', id: target }) },
			);
		}
		items.push({ id: 'copy-latest', label: 'Copy latest transcript to clipboard', run: copyLatest });
		return items;
	});

	let open = $state(false);
	useKeyboard({ 'mod+k': () => { open = true; } });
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
