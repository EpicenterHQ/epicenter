<script lang="ts">
	import {
		type CommandGroup,
		type IdentifiedCommand,
		isCommandAvailable,
	} from './commands.js';
	import { createKeyboardOverlay } from './keyboard.svelte.js';
	import { paletteResults } from './palette.js';
	import { createPicker } from './picker.svelte.js';
	import { isPlainClick } from './route.js';
	import { route, runCommand } from './route.svelte.js';
	import Shortcut from './Shortcut.svelte';

	let {
		groups,
		open = $bindable(false),
	}: {
		groups: readonly CommandGroup[];
		open?: boolean;
	} = $props();
	let dialog: HTMLDialogElement;
	const uid = $props.id();
	createKeyboardOverlay(() => open);

	function choose(command: IdentifiedCommand) {
		if (!isCommandAvailable(command)) return;
		open = false;
		dialog.close();
		runCommand(command);
	}

	const picker = createPicker({
		results: (query) => (open ? paletteResults(groups, query) : []),
		onselect: (result) => choose(result.command),
		preselect: () => false,
	});

	let openedFor: string | undefined;
	$effect(() => {
		if (!open) {
			openedFor = undefined;
			dialog.close();
			picker.query = '';
		} else if (openedFor === undefined) {
			// Escape clears dialog.open before the queued close event. A route
			// change in that gap must not start a second modal session.
			openedFor = route.hash;
			dialog.showModal();
			dialog.querySelector('input')?.focus();
		} else if (route.hash !== openedFor) {
			open = false;
		}
	});

	// The selected command has stable identity. DOM IDs only need to name a rendered option.
	const byGroup = $derived(Map.groupBy(picker.shown, (item) => item.group));
	const optionIds = $derived(
		new Map(picker.shown.map((item, index) => [item.id, uid + '-' + index])),
	);
	const activeId = $derived(
		picker.cursor ? optionIds.get(picker.cursor) : undefined,
	);
	$effect(() => {
		if (open && activeId)
			document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
	});
</script>

<dialog
	bind:this={dialog}
	aria-label="Command palette"
	oncancel={() => {
		// Release keyboard ownership on Escape, before the next keydown.
		// The browser can defer the close event until the next frame.
		open = false;
	}}
	onclose={() => {
		if (!dialog.open) open = false;
	}}
>
	{#if open}
		<input
			role="combobox"
			aria-label="Search commands"
			aria-expanded="true"
			aria-controls={uid}
			aria-activedescendant={activeId}
			placeholder="Search…"
			bind:value={picker.query}
			onkeydown={picker.onkeydown}
		/>
		<div id={uid} role="listbox" aria-label="Results">
			{#each groups as group, index}
				{@const matches = byGroup.get(index)}
				{#if matches}
					<div role="group" aria-label={group.label}>
						{#if groups.length > 1}<h3>{group.label}</h3>{/if}
						{#each matches as { command } (command.id)}
							{@const link = isCommandAvailable(command)
								? command.href
								: undefined}
							<!-- svelte-ignore a11y_click_events_have_key_events (combobox owns focus) -->
							<svelte:element
								this={link ? 'a' : 'div'}
								href={link}
								role="option"
								tabindex="-1"
								id={optionIds.get(command.id)}
								aria-selected={picker.cursor === command.id}
								aria-disabled={!isCommandAvailable(command)}
								onmousedown={(event: MouseEvent) => event.preventDefault()}
								onclick={(event: MouseEvent) => {
									if (link && !isPlainClick(event)) return;
									event.preventDefault();
									choose(command);
								}}
							>
								{command.label}
								{#if command.shortcut}<Shortcut keys={command.shortcut} />{/if}
							</svelte:element>
						{/each}
					</div>
				{/if}
			{/each}
			{#if !picker.shown.length}<p>No matches</p>{/if}
		</div>
	{/if}
</dialog>

<style>
	dialog {
		background: var(--background);
		color: var(--foreground);
		width: min(32rem, 92vw);
		margin: 12vh auto auto;
		border: 1px solid var(--border);
		border-radius: 1rem;
		box-shadow: 0 18px 60px #0002;
	}
	dialog::backdrop {
		background: #0004;
	}
	input {
		width: 100%;
		padding: 1rem;
		outline-offset: -3px;
		border-bottom: 1px solid var(--border);
	}
	[role='listbox'] {
		padding: 0.5rem;
		overflow: auto;
		max-height: 58vh;
	}
	dialog :global([role='option']) {
		display: flex;
		justify-content: space-between;
		padding: 0.6rem;
		border-radius: 0.5rem;
		cursor: pointer;
	}
	dialog :global([aria-disabled='true']) {
		opacity: 0.5;
	}
	dialog :global([aria-selected='true']),
	dialog :global([role='option']:hover) {
		background: var(--muted);
	}
	h3,
	p {
		font-size: 0.8rem;
		color: var(--muted-foreground);
		padding: 0.65rem;
	}
</style>
