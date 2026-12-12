<script lang="ts" generics="T extends Destination">
	import { untrack, type Snippet } from 'svelte';
	import { type Command, runCommand } from './commands.js';
	import { createPicker } from './picker.svelte.js';
	import { type Destination, type PaletteResult, mayPreselect, paletteResults } from './palette.js';
	import Button from './Button.svelte';
	import Dialog from './Dialog.svelte';
	import Input from './Input.svelte';
	import List from './List.svelte';
	import ListLabel from './ListLabel.svelte';
	import Row from './Row.svelte';
	import Shortcut from './Shortcut.svelte';
	import State from './State.svelte';

	let {
		open = $bindable(false), label, shortcut, destinations, group, commands, scope,
		context, corner: destinationCorner, onpreload, onselect,
	}: {
		open?: boolean;
		label: string;
		shortcut?: string;
		destinations: readonly T[];
		group: string;
		commands: readonly Command[];
		/** Identity of the current view and target, independent of its displayed name. */
		scope: string;
		context?: string;
		corner?: Snippet<[T]>;
		onpreload?: (item: T) => void;
		onselect: (item: T) => void;
	} = $props();

	let openedFor = $state<string>();
	let input = $state<HTMLInputElement | null>(null);
	const picker = createPicker<PaletteResult<T>>({
		results: query => open ? paletteResults(query, destinations, commands, scope) : [],
		preselect: mayPreselect,
		onselect: pick,
	});
	const only = $derived(picker.query.trimStart().startsWith('>'));
	const active = $derived(picker.shown.find(item => item.id === picker.cursor));

	$effect(() => {
		if (!open) {
			openedFor = undefined;
		} else if (openedFor === undefined) {
			openedFor = scope;
			untrack(() => { picker.query = ''; });
		} else if (openedFor !== scope) {
			open = false;
		}
	});

	// A command that disappears and later becomes available needs a fresh choice.
	$effect(() => {
		if (open && !active) picker.cursor = undefined;
	});

	function pick(result: PaletteResult<T>) {
		// Look up the live action for this exact target, including on pointer activation.
		const current = picker.shown.find(item => item.id === result.id);
		if (!current || openedFor !== scope) return;
		open = false;
		if ('destination' in current) onselect(current.destination);
		else runCommand(current.command);
	}

	// List follows cursor changes. The phone keyboard can shrink the scroll
	// area while the cursor stays on the same result.
	function keepCursorVisible(list: HTMLUListElement) {
		const body = list.parentElement;
		if (!body) return;
		const observer = new ResizeObserver(() => {
			list.querySelector('[data-cursor]')?.scrollIntoView({ block: 'nearest' });
		});
		observer.observe(body);
		return () => observer.disconnect();
	}

	// A native search input can consume Escape to clear its text before the dialog closes.
	function close() {
		open = false;
	}

	function toggleMode() {
		picker.query = only ? picker.query.trimStart().slice(1).trimStart() : '> ' + picker.query;
		input?.focus();
	}
</script>

<Dialog bind:open {label} shortcuts={shortcut ? { Esc: close, [shortcut]: close } : { Esc: close }}>
	{#snippet top()}
		<div class="flex items-center gap-2">
			<Input bind:ref={input} type="search" autofocus aria-label={label} placeholder={label}
				bind:value={picker.query} onkeydown={picker.onkeydown} />
			<Button class="touch-manipulation" variant={only ? 'default' : 'plain'} aria-pressed={only} aria-label="Commands only"
				title="Commands only (>)" onclick={toggleMode}>&gt;<span class="hidden sm:inline">Commands</span></Button>
		</div>
		<span class="sr-only" role="status">
			{#if active}{'command' in active ? active.command.label : active.destination.title}
			{:else if picker.shown.length}Use the arrow keys to choose a result.
			{:else}No matches.{/if}
		</span>
	{/snippet}
	{#if picker.shown.length}
		<List {@attach keepCursorVisible} {label} variant="nav" bind:cursor={picker.cursor}>
			{#each picker.shown as item, index (item.id)}
				{@const previous = picker.shown[index - 1]}
				{#if 'destination' in item}
					{@const destination = item.destination}
					{#if !previous || 'command' in previous}
						<ListLabel>{previous ? 'More ' + group.toLowerCase() : group}</ListLabel>
					{/if}
					<Row value={item.id} href={destination.href} when={destination.when} current={picker.cursor === item.id}
						onfocus={() => onpreload?.(destination)} onpointerdown={() => onpreload?.(destination)}
						onclick={event => {
							if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
							event.preventDefault();
							pick(item);
						}}>
						{destination.title}
						{#snippet corner()}{@render destinationCorner?.(destination)}{/snippet}
					</Row>
				{:else}
					{#if !previous || 'destination' in previous}
						<ListLabel><span class="line-clamp-2 wrap-anywhere">{context ? `Commands · ${context}` : 'Commands'}</span></ListLabel>
					{/if}
					<Row value={item.id} current={picker.cursor === item.id} onclick={() => pick(item)}>
						{item.command.label}
						{#snippet corner()}
							{#if !active && !index}<span class="type-meta hidden [@media(hover:hover)]:inline">↓ to select</span>{/if}
							{#if item.command.shortcut}<Shortcut keys={item.command.shortcut} />{/if}
						{/snippet}
					</Row>
				{/if}
			{/each}
		</List>
	{:else}
		<State kind="empty">{only ? 'No matching commands.' : 'No matches.'}</State>
	{/if}
</Dialog>
