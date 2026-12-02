<script lang="ts">
	import * as Command from '@epicenter/ui/command';
	import * as Dialog from '@epicenter/ui/dialog';
	import CopyIcon from '@lucide/svelte/icons/copy';
	import EarIcon from '@lucide/svelte/icons/ear';
	import MicIcon from '@lucide/svelte/icons/mic';
	import XIcon from '@lucide/svelte/icons/x';
	import { goto } from '$app/navigation';
	import type { WindowActionName } from '#lib/actions.ts';
	import type { Settings } from '#lib/data/settings.ts';
	import { getDictation } from '#lib/dictation-view.ts';
	import { shortcuts } from '#lib/platform/index.ts';
	import { getActions } from '#lib/run.ts';
	import { isMac, shortcutLabel } from '#lib/shortcut.ts';
	import { MAIN_PAGES, SETTINGS_PAGE, SETTINGS_SECTIONS } from './navigation';

	const ACTION_GROUPS = ['Recording', 'Transcripts'] as const;
	type PaletteItem = {
		group: (typeof ACTION_GROUPS)[number];
		title: string;
		icon: typeof MicIcon;
		shortcut?: string;
		keywords?: string[];
	};

	let { settings }: { settings: Settings | undefined } = $props();

	const { perform } = getActions();
	const dictation = getDictation();
	const recording = $derived(dictation.take().kind === 'recording');
	const listening = $derived(dictation.handsFree().kind === 'listening');
	/** Every window action as the palette shows it; a new one does not compile until it has a row. */
	const palette: Record<WindowActionName, PaletteItem> = $derived({
		'toggle-recording': {
			group: 'Recording',
			title: recording ? 'Stop recording' : listening ? 'Stop listening' : 'Start recording',
			icon: MicIcon,
			shortcut: settings?.['shortcut.toggle'],
		},
		'cancel-recording': {
			group: 'Recording',
			title: 'Cancel recording',
			icon: XIcon,
			shortcut: settings?.['shortcut.escapeCancels'] ? 'Escape' : undefined,
		},
		'toggle-hands-free': {
			group: 'Recording',
			title: listening ? 'Turn off hands-free' : 'Turn on hands-free',
			icon: EarIcon,
			shortcut: settings?.['shortcut.handsFree'],
		},
		'copy-latest': {
			group: 'Transcripts',
			title: 'Copy latest transcript',
			icon: CopyIcon,
			keywords: ['clipboard'],
		},
	});
	const names = $derived(Object.keys(palette) as WindowActionName[]);
	/** The places a person goes, under the heading each is listed by. */
	const DESTINATIONS = [
		{
			heading: SETTINGS_PAGE.label,
			pages: SETTINGS_SECTIONS.map((section) => ({ ...section, icon: SETTINGS_PAGE.icon })),
		},
		{ heading: 'Go to', pages: [...MAIN_PAGES, SETTINGS_PAGE] },
	];

	let open = $state(false);
	let search = $state('');

	function setOpen(next: boolean) {
		if (next) search = '';
		open = next;
	}

	function togglePalette(event: KeyboardEvent) {
		// The shortcut recorder handles keydown during capture.
		if (event.defaultPrevented || event.altKey || event.shiftKey) return;
		const hasModifier = isMac() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
		if (!hasModifier || event.key.toLowerCase() !== 'k') return;
		event.preventDefault();
		if (!event.repeat) setOpen(!open);
	}
</script>

<svelte:window onkeydown={togglePalette} />

<Dialog.Root bind:open={() => open, setOpen}>
	<Dialog.Content showCloseButton={false} class="top-10 translate-y-0 p-0">
		<Dialog.Header class="sr-only">
			<Dialog.Title>Command palette</Dialog.Title>
			<Dialog.Description>Search for actions and pages.</Dialog.Description>
		</Dialog.Header>
		<!-- Bits UI's Ctrl+K navigation would consume the palette toggle. -->
		<Command.Root
			vimBindings={false}
			filter={(title, query, keywords = []) => {
				const term = query.trim().toLowerCase();
				return Number([title, ...keywords].some((text) => text.toLowerCase().includes(term)));
			}}
		>
			<Command.Input aria-label="Search actions" placeholder="Search actions…" bind:value={search} />
			<Command.List class="max-h-[calc(100dvh-6rem)]">
				<Command.Empty>No matching actions or pages.</Command.Empty>
				{#each ACTION_GROUPS as group (group)}
					<Command.Group heading={group}>
						{#each names.filter((name) => palette[name].group === group) as name (name)}
							{@const item = palette[name]}
							<Command.Item
								value={item.title}
								keywords={[name, ...(item.keywords ?? [])]}
								onSelect={() => {
									setOpen(false);
									perform(name);
								}}
							>
								<item.icon />
								{item.title}
								{#if shortcuts.available && item.shortcut}
									<Command.Shortcut>{shortcutLabel(item.shortcut, isMac())}</Command.Shortcut>
								{/if}
							</Command.Item>
						{/each}
					</Command.Group>
					<Command.Separator />
				{/each}
				{#each DESTINATIONS as { heading, pages }, index (heading)}
					{#if index > 0}<Command.Separator />{/if}
					<Command.Group {heading}>
						{#each pages as item (item.href)}
							<Command.Item
								value={item.label}
								keywords={[heading]}
								onSelect={() => {
									setOpen(false);
									void goto(item.href);
								}}
							>
								<item.icon />
								{item.label}
							</Command.Item>
						{/each}
					</Command.Group>
				{/each}
			</Command.List>
		</Command.Root>
	</Dialog.Content>
</Dialog.Root>
