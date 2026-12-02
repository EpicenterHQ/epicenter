<script lang="ts">
	import { Button } from '@epicenter/ui/button';
	import * as Command from '@epicenter/ui/command';
	import * as Dialog from '@epicenter/ui/dialog';
	import { tick } from 'svelte';
	import { type ActionName } from '#lib/actions.ts';
	import { getActions, type Listed } from '#lib/run.ts';
	import { isMac } from '#lib/shortcut.ts';
	import ActionForm from './ActionForm.svelte';

	const { listing, perform } = getActions();
	let open = $state(false);
	let selected = $state.raw<Listed<ActionName>>();
	let search = $state('');
	let searchInput = $state<HTMLInputElement | null>(null);
	let backButton = $state<HTMLButtonElement | null>(null);

	function setOpen(next: boolean) {
		if (next) {
			selected = undefined;
			search = '';
		}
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
	<Dialog.Content
		showCloseButton={false}
		class={selected
			? 'flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0'
			: 'rounded-xl! top-1/3 translate-y-0 overflow-hidden p-0'}
	>
		{#if selected}
			{@const action = selected}
			<Dialog.Header class="gap-2 p-4">
				<Button
					variant="ghost"
					size="sm"
					class="self-start"
					bind:ref={backButton}
					onclick={async () => {
						selected = undefined;
						await tick();
						searchInput?.focus();
					}}
				>Back to actions</Button>
				<Dialog.Title>{action.description}</Dialog.Title>
				<Dialog.Description>Choose the fields to send.</Dialog.Description>
			</Dialog.Header>
			<ActionForm input={action.input} onsubmit={(values) => {
				perform(action.name, values);
				setOpen(false);
			}} />
		{:else}
			<Dialog.Header class="sr-only">
				<Dialog.Title>Command palette</Dialog.Title>
				<Dialog.Description>Search for an action to run.</Dialog.Description>
			</Dialog.Header>
			<!-- Bits UI's Ctrl+K navigation would consume the palette toggle. -->
			<Command.Root vimBindings={false}>
				<Command.Input aria-label="Search actions" placeholder="Search actions…" bind:value={search} bind:ref={searchInput} />
				<Command.List>
					<Command.Empty>No matching actions.</Command.Empty>
					{#each listing as action (action.name)}
						<Command.Item value={action.name} keywords={[action.description]} onSelect={async () => {
							if (Object.keys(action.input.properties).length === 0) {
								setOpen(false);
								perform(action.name);
								return;
							}
							selected = action;
							await tick();
							backButton?.focus();
						}}>
							{action.description}
						</Command.Item>
					{/each}
				</Command.List>
			</Command.Root>
		{/if}
	</Dialog.Content>
</Dialog.Root>
