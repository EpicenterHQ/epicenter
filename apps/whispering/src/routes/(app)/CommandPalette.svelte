<script lang="ts">
	import type { Answer } from '@epicenter/core/action';
	import { Button } from '@epicenter/ui/button';
	import * as Command from '@epicenter/ui/command';
	import { CopyButton } from '@epicenter/ui/copy-button';
	import * as Dialog from '@epicenter/ui/dialog';
	import CopyIcon from '@lucide/svelte/icons/copy';
	import EarIcon from '@lucide/svelte/icons/ear';
	import FileIcon from '@lucide/svelte/icons/file';
	import MicIcon from '@lucide/svelte/icons/mic';
	import XIcon from '@lucide/svelte/icons/x';
	import { tick } from 'svelte';
	import { goto } from '$app/navigation';
	import type { ActionName } from '#lib/actions.ts';
	import type { Settings } from '#lib/data/settings.ts';
	import { getDictation } from '#lib/dictation-view.ts';
	import { shortcuts } from '#lib/platform/index.ts';
	import { getActions, type Listed } from '#lib/run.ts';
	import { isMac, shortcutLabel } from '#lib/shortcut.ts';
	import ActionForm from './ActionForm.svelte';
	import { MAIN_PAGES, SETTINGS_PAGE, SETTINGS_SECTIONS } from './navigation';

	const GROUPS = ['Recording', 'Transcripts', 'Settings'] as const;
	type PaletteItem = {
		group: (typeof GROUPS)[number];
		title: string;
		icon: typeof MicIcon;
		shortcut?: string;
		keywords?: string[];
	};
	type SelectedAction = Listed<ActionName> & { title: string };

	let {
		perform,
		settings,
	}: {
		perform: (name: ActionName, input?: unknown) => Promise<Answer>;
		settings: Settings | undefined;
	} = $props();

	const { listing } = getActions();
	const dictation = getDictation();
	const recording = $derived(dictation.take().kind === 'recording');
	const listening = $derived(dictation.handsFree().kind === 'listening');
	const palette: Record<ActionName, PaletteItem> = $derived({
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
		'transcribe-file': {
			group: 'Transcripts',
			title: 'Transcribe a file…',
			icon: FileIcon,
		},
		set: {
			group: 'Settings',
			title: 'Change settings…',
			icon: SETTINGS_PAGE.icon,
		},
	});
	const destinations = [
		...MAIN_PAGES,
		...SETTINGS_SECTIONS.map(({ label, href }) => ({
			label: `${SETTINGS_PAGE.label}: ${label}`,
			href,
			icon: SETTINGS_PAGE.icon,
		})),
	];

	let open = $state(false);
	let selected = $state.raw<SelectedAction>();
	/** The run whose answer the palette waits for; a new one each time, so an answer nobody waits for is dropped. */
	let waiting = $state.raw<object>();
	/** What the selected action answered; `code` when it is JSON and not plain text. */
	let result = $state.raw<{ text: string; code: boolean }>();
	let search = $state('');
	let searchInput = $state<HTMLInputElement | null>(null);
	let backButton = $state<HTMLButtonElement | null>(null);

	/** Leave the selected action, its run and its answer. */
	function clear() {
		selected = undefined;
		waiting = undefined;
		result = undefined;
	}

	function setOpen(next: boolean) {
		if (next) {
			clear();
			search = '';
		} else waiting = undefined;
		open = next;
	}

	async function selectAction(action: Listed<ActionName>, title: string) {
		if (Object.keys(action.input.properties).length === 0) {
			setOpen(false);
			void perform(action.name);
			return;
		}
		selected = { ...action, title };
		await tick();
		backButton?.focus();
	}

	async function submit(action: Listed<ActionName>, values: unknown) {
		const mine = {};
		waiting = mine;
		const { data, error } = await perform(action.name, values);
		// The person closed the palette or went back while it ran.
		if (waiting !== mine) return;
		waiting = undefined;
		if (error !== null) return;
		if (data === null) return setOpen(false);
		result =
			typeof data === 'string'
				? { text: data, code: false }
				: { text: JSON.stringify(data, null, 2), code: true };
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
	<Dialog.Content
		showCloseButton={false}
		class={selected ? 'flex flex-col gap-4' : 'top-10 translate-y-0 p-0'}
	>
		{#if selected}
			{@const action = selected}
			<Dialog.Header>
				<Button
					variant="ghost"
					size="sm"
					class="self-start"
					bind:ref={backButton}
					onclick={async () => {
						clear();
						await tick();
						searchInput?.focus();
					}}
				>Back to actions</Button>
				<Dialog.Title>{action.title}</Dialog.Title>
				<Dialog.Description>{action.description}</Dialog.Description>
			</Dialog.Header>
			{#if result}
				<div class="min-h-0 overflow-y-auto" aria-live="polite">
					{#if result.text === ''}
						<p class="text-muted-foreground text-sm">The answer is empty.</p>
					{:else}
						<pre
							class={[
								'text-sm break-words whitespace-pre-wrap select-text',
								result.code ? 'font-mono' : 'font-sans',
							]}>{result.text}</pre>
					{/if}
				</div>
				<Dialog.Footer>
					<CopyButton text={result.text} variant="outline" size="default" tabindex={0} disabled={result.text === ''}>
						Copy
					</CopyButton>
					<Button onclick={() => setOpen(false)}>Done</Button>
				</Dialog.Footer>
			{:else}
				<ActionForm
					input={action.input}
					running={waiting !== undefined}
					onsubmit={(values) => void submit(action, values)}
				/>
			{/if}
		{:else}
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
				<Command.Input aria-label="Search actions" placeholder="Search actions…" bind:value={search} bind:ref={searchInput} />
				<Command.List class="max-h-[calc(100dvh-6rem)]">
					<Command.Empty>No matching actions or pages.</Command.Empty>
					{#each GROUPS as group (group)}
						<Command.Group heading={group}>
							{#each listing.filter((action) => palette[action.name].group === group) as action (action.name)}
								{@const item = palette[action.name]}
								<Command.Item
									value={item.title}
									keywords={[action.name, action.description, ...(item.keywords ?? [])]}
									onSelect={() => void selectAction(action, item.title)}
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
					<Command.Group heading="Go to">
						{#each destinations as item (item.href)}
							<Command.Item value={item.label} onSelect={() => {
								setOpen(false);
								void goto(item.href);
							}}>
								<item.icon />
								{item.label}
							</Command.Item>
						{/each}
					</Command.Group>
				</Command.List>
			</Command.Root>
		{/if}
	</Dialog.Content>
</Dialog.Root>
