<!--
	The command palette (⌘K): every action, by name. An action with no
	input runs as it is chosen and the palette closes. One with input opens
	a form built from its fields, and what it answers shows in place of the
	form: text as it is, anything else as JSON. An answer of nothing closes
	the palette, and a failure is toasted by `perform` and leaves the form
	up to be corrected.
-->
<script lang="ts">
	import type { Answer } from '@epicenter/core/action';
	import { Button } from '@epicenter/ui/button';
	import * as Command from '@epicenter/ui/command';
	import { CopyButton } from '@epicenter/ui/copy-button';
	import * as Dialog from '@epicenter/ui/dialog';
	import { tick } from 'svelte';
	import { type ActionName } from '#lib/actions.ts';
	import { getActions, type Listed } from '#lib/run.ts';
	import { isMac } from '#lib/shortcut.ts';
	import ActionForm from './ActionForm.svelte';

	let {
		perform,
	}: {
		/** The layout's own `perform`, which also answers: the palette is the one place that shows an answer's data. */
		perform: (name: ActionName, input?: unknown) => Promise<Answer>;
	} = $props();

	const { listing } = getActions();
	let open = $state(false);
	let selected = $state.raw<Listed<ActionName>>();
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
						clear();
						await tick();
						searchInput?.focus();
					}}
				>Back to actions</Button>
				<Dialog.Title>{action.description}</Dialog.Title>
				<Dialog.Description>
					{result ? 'The action answered this.' : 'Choose the fields to send.'}
				</Dialog.Description>
			</Dialog.Header>
			{#if result}
				<div class="min-h-0 flex-1 overflow-y-auto border-t px-4 py-3" aria-live="polite">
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
				<footer class="flex justify-end gap-2 border-t p-3">
					<CopyButton text={result.text} variant="outline" size="default" tabindex={0} disabled={result.text === ''}>
						Copy
					</CopyButton>
					<Button onclick={() => setOpen(false)}>Done</Button>
				</footer>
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
								void perform(action.name);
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
