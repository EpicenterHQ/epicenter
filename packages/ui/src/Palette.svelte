<script lang="ts" generics="T extends Destination">
	import { type Snippet, untrack } from 'svelte';

	import Button from './Button.svelte';
	import { type Command, isCommandAvailable } from './commands.js';
	import * as Dialog from './dialog.js';
	import Input from './Input.svelte';
	import List from './List.svelte';
	import ListLabel from './ListLabel.svelte';
	import {
		type Choice,
		type Destination,
		mayPreselect,
		type PaletteResult,
		paletteResults,
		type Prompt,
	} from './palette.js';
	import { createPicker } from './picker.svelte.js';
	import { isPlainClick } from './route.js';
	import { runCommand } from './route.svelte.js';
	import Row from './Row.svelte';
	import Shortcut from './Shortcut.svelte';
	import State from './State.svelte';

	let {
		open = $bindable(false),
		label,
		shortcut,
		destinations,
		group,
		commands,
		scope,
		context,
		corner: destinationCorner,
		commandCorner,
		passageGroup = 'Found in text',
		note,
		onpreload,
		onselect,
	}: {
		open?: boolean;
		label: string;
		shortcut?: string;
		destinations: readonly T[];
		group: string;
		commands: readonly (Command | Prompt)[];
		/** Identity of the current view and target, independent of its displayed name. */
		scope: string;
		context?: string;
		corner?: Snippet<[T]>;
		/** For a command without a screen binding, such as a shortcut a native app owns. */
		commandCorner?: Snippet<[Command | Prompt]>;
		/** Heading for destinations found through their `passages`. */
		passageGroup?: string;
		/** What a search covers, shown under its results, such as when some text is still loading. */
		note?: string;
		onpreload?: (item: T) => void;
		onselect: (item: T) => void;
	} = $props();

	let openedFor = $state<string>();
	let input = $state<HTMLInputElement | null>(null);
	let promptId = $state<string>();
	const prompt = $derived(
		commands.find(
			(item): item is Prompt =>
				'choices' in item && item.id === promptId && isCommandAvailable(item),
		),
	);
	const search = createPicker<PaletteResult<T>>({
		results: (query) =>
			open ? paletteResults(query, destinations, commands, scope) : [],
		preselect: mayPreselect,
		onselect: pick,
	});
	const answers = createPicker<Choice>({
		results: (query) => (open ? (prompt?.choices(query) ?? []) : []),
		preselect: (_, query) => query.trim() !== '',
		onselect: submit,
	});
	const picker = $derived(promptId === undefined ? search : answers);
	const only = $derived(search.query.trimStart().startsWith('>'));
	const active = $derived(
		picker.shown.find((item) => item.id === picker.cursor),
	);
	const hint = $derived(
		prompt?.empty ?? (only ? 'No matching commands.' : 'No matches.'),
	);

	$effect(() => {
		if (!open) {
			openedFor = undefined;
			promptId = undefined;
		} else if (openedFor === undefined) {
			openedFor = scope;
			untrack(() => {
				search.query = '';
			});
		} else if (openedFor !== scope) {
			open = false;
		} else if (promptId !== undefined && !prompt) {
			// A remote edit must not redirect continued typing into the page.
			search.cursor = undefined;
			back();
		}
	});

	// A command that disappears and later becomes available needs a fresh choice.
	$effect(() => {
		if (open && !active) picker.cursor = undefined;
	});

	function pick(result: PaletteResult<T>) {
		// Look up the live action for this exact target, including on pointer activation.
		const current = search.shown.find((item) => item.id === result.id);
		if (!current || promptId !== undefined || openedFor !== scope) return;
		if (current.command === undefined) {
			open = false;
			onselect(current.destination);
			return;
		}
		if ('choices' in current.command) {
			promptId = current.command.id;
			answers.query = '';
			input?.focus();
			return;
		}
		open = false;
		runCommand(current.command);
	}

	function follow(event: MouseEvent, item: PaletteResult<T>) {
		if (!isPlainClick(event)) return;
		event.preventDefault();
		pick(item);
	}

	function submit(choice: { id: string }) {
		const current = answers.shown.find((item) => item.id === choice.id);
		if (!current || !prompt || openedFor !== scope) return;
		open = false;
		current.run();
	}

	function back() {
		if (promptId === undefined) return close();
		promptId = undefined;
		input?.focus();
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
		search.query = only
			? search.query.trimStart().slice(1).trimStart()
			: '> ' + search.query;
		input?.focus();
	}
</script>

<!-- Results that arrive after typing stops are never selected for you, so say how. -->
{#snippet choose()}
	<span class="type-meta hidden [@media(hover:hover)]:inline">↓ to select</span>
{/snippet}

<Dialog.Root
	bind:open
	shortcuts={shortcut ? { Esc: back, [shortcut]: close } : { Esc: back }}
>
	<Dialog.Content aria-label={label}>
		<Dialog.Header>
			<div class="flex items-center gap-2">
				{#if prompt}
					<Button variant="ghost" onclick={back} aria-label="Back to search"
						>‹ Back</Button
					>
				{/if}
				<Input
					bind:ref={input}
					type="search"
					autofocus
					aria-label={prompt?.label ?? label}
					placeholder={prompt?.placeholder ?? label}
					autocomplete="off"
					bind:value={picker.query}
					onkeydown={picker.onkeydown}
				/>
				{#if !prompt}
					<Button
						class="touch-manipulation"
						variant={only ? 'secondary' : 'ghost'}
						aria-pressed={only}
						aria-label="Commands only"
						title="Commands only (>)"
						onclick={toggleMode}
						>&gt;<span class="hidden sm:inline">Commands</span></Button
					>
				{/if}
			</div>
			<span class="sr-only" role="status">
				{#if active && 'label' in active}{active.label}{active.detail
						? ', ' + active.detail
						: ''}
				{:else if active}{active.command !== undefined
						? active.command.label
						: active.destination.title}{active.excerpt
						? ', ' + active.excerpt.pieces.map((piece) => piece.text).join('')
						: ''}
				{:else if picker.shown.length}Use the arrow keys to choose a result.
				{:else}{hint}{/if}
			</span>
		</Dialog.Header>
		<Dialog.Body>
			{#if prompt}
				<List
					{@attach keepCursorVisible}
					label={prompt.label}
					variant="menu"
					bind:cursor={answers.cursor}
				>
					<ListLabel
						><span class="line-clamp-2 wrap-anywhere"
							>{prompt.label.replace(/…$/, '')}{context
								? ' · ' + context
								: ''}</span
						></ListLabel
					>
					{#each answers.shown as choice (choice.id)}
						<Row
							value={choice.id}
							current={answers.cursor === choice.id}
							corner={choice.detail}
							onclick={() => submit(choice)}>{choice.label}</Row
						>
					{/each}
				</List>
				{#if !answers.shown.length}<State kind="empty">{hint}</State>{/if}
			{:else if search.shown.length}
				<List
					{@attach keepCursorVisible}
					{label}
					variant="menu"
					bind:cursor={search.cursor}
				>
					{#each search.shown as item, index (item.id)}
						{@const previous = search.shown[index - 1]}
						{#if item.command === undefined}
							{@const destination = item.destination}
							{#if item.excerpt}
								{#if !previous?.excerpt}<ListLabel>{passageGroup}</ListLabel
									>{/if}
							{:else if !previous || previous.command !== undefined}
								<ListLabel
									>{previous ? 'More ' + group.toLowerCase() : group}</ListLabel
								>
							{/if}
							<Row
								value={item.id}
								href={destination.href}
								when={destination.when}
								detail={item.excerpt ? excerpt : undefined}
								current={search.cursor === item.id}
								onfocus={() => onpreload?.(destination)}
								onpointerdown={() => onpreload?.(destination)}
								onclick={(event) => follow(event, item)}
							>
								{destination.title}
								{#snippet corner()}
									{#if !active && !index}{@render choose()}{/if}
									{@render destinationCorner?.(destination)}
								{/snippet}
							</Row>
							{#snippet excerpt()}
								{#if item.excerpt?.by}{item.excerpt
										.by}:{' '}{/if}{#each item.excerpt?.pieces ?? [] as piece, i (i)}{#if piece.hit}<mark
											class="text-foreground bg-transparent font-semibold"
											>{piece.text}</mark
										>{:else}{piece.text}{/if}{/each}
							{/snippet}
						{:else}
							{#if !previous || previous.destination !== undefined}
								<ListLabel
									><span class="line-clamp-2 wrap-anywhere"
										>{context ? `Commands · ${context}` : 'Commands'}</span
									></ListLabel
								>
							{/if}
							{@const href =
								'href' in item.command ? item.command.href : undefined}
							<Row
								value={item.id}
								{href}
								current={search.cursor === item.id}
								onclick={(event) => (href ? follow(event, item) : pick(item))}
							>
								{item.command.label}
								{#snippet corner()}
									{#if !active && !index}{@render choose()}{/if}
									{#if 'shortcut' in item.command && item.command.shortcut}
										<Shortcut keys={item.command.shortcut} />
									{:else}
										{@render commandCorner?.(item.command)}
									{/if}
								{/snippet}
							</Row>
						{/if}
					{/each}
				</List>
			{:else}
				<State kind="empty">{hint}</State>
			{/if}
			{#if note && !prompt && !only && search.query.trim()}
				<p class="type-meta px-3 py-2">{note}</p>
			{/if}
		</Dialog.Body>
	</Dialog.Content>
</Dialog.Root>
