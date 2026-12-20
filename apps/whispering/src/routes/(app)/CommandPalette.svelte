<script lang="ts">
	import { Palette, useKeyboard, type Command } from '@epicenter/ui';
	import { goto } from '$app/navigation';
	import type { WindowActionName } from '#lib/actions.ts';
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

	const dictation = getDictation();
	const recording = $derived(dictation.microphone().kind === 'listening');
	// Rust owns the global shortcut. Show its exact spelling (including ⇧;),
	// since parsing it as a screen binding would discard some modifiers.
	const shortcut = $derived(dictation.shortcut());
	const labels: Record<WindowActionName, string> = $derived({
		'toggle-recording': `${recording ? 'Stop' : 'Start'} recording${shortcut ? ' · ' + shortcut : ''}`,
		'cancel-recording': 'Cancel recording',
		'copy-latest': 'Copy latest transcript to clipboard',
	});
	const commands: Command[] = $derived((Object.keys(labels) as WindowActionName[]).map(id => ({
		id, label: labels[id],
		shortcut: id === 'cancel-recording' ? 'Esc' : undefined,
		run: () => dictation.perform(id),
	})));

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
	scope={recording ? 'recording' : 'idle'}
	onselect={({ href }) => void goto(href)}
/>
