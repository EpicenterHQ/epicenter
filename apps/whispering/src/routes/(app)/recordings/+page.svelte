<!--
	Recordings, as one table, newest first, a page of 50 at a time: find,
	read, copy, redo. A row plays its audio (▶), copies its text (Copy), and
	opens its whole transcript in a box over the row to read; "…" holds
	Transcribe again and Delete. Nothing here edits a recording. Status says something only when something went wrong, and pointing
	at it says why. Ticking rows swaps search and the filter for what to do
	with them.

	`?id=` (from the pill and Home) opens that recording's box on its page,
	then leaves the address. ↑ and ↓ move between rows and pages, Enter opens
	the text, Space plays, ⌘C copies, Escape closes.
-->
<script lang="ts">
	import { Badge } from '#lib/components/ui/badge/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Checkbox } from '#lib/components/ui/checkbox/index.ts';
	import * as Command from '#lib/components/ui/command/index.ts';
	import { confirmationDialog } from '#lib/components/ui/confirmation-dialog/index.ts';
	import { CopyButton } from '#lib/components/ui/copy-button/index.ts';
	import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.ts';
	import * as Empty from '#lib/components/ui/empty/index.ts';
	import { IconButton } from '#lib/components/ui/icon-button/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import * as Popover from '#lib/components/ui/popover/index.ts';
	import { Separator } from '#lib/components/ui/separator/index.ts';
	import { Spinner } from '#lib/components/ui/spinner/index.ts';
	import * as Table from '#lib/components/ui/table/index.ts';
	import { toastOnError } from '#lib/components/ui/toast-on-error/index.ts';
	import * as Tooltip from '#lib/components/ui/tooltip/index.ts';
	import { cn } from '#lib/components/ui/utils.ts';
	import ArrowDownIcon from '@lucide/svelte/icons/arrow-down';
	import ArrowUpIcon from '@lucide/svelte/icons/arrow-up';
	import CheckIcon from '@lucide/svelte/icons/check';
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import ChevronsLeftIcon from '@lucide/svelte/icons/chevrons-left';
	import ChevronsRightIcon from '@lucide/svelte/icons/chevrons-right';
	import CirclePlusIcon from '@lucide/svelte/icons/circle-plus';
	import ClipboardIcon from '@lucide/svelte/icons/clipboard';
	import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
	import FolderOpenIcon from '@lucide/svelte/icons/folder-open';
	import ListIcon from '@lucide/svelte/icons/list';
	import PauseIcon from '@lucide/svelte/icons/pause';
	import PlayIcon from '@lucide/svelte/icons/play';
	import RotateCwIcon from '@lucide/svelte/icons/rotate-cw';
	import Trash2Icon from '@lucide/svelte/icons/trash-2';
	import XIcon from '@lucide/svelte/icons/x';
	import { createQuery } from '@tanstack/svelte-query';
	import { convertFileSrc } from '@tauri-apps/api/core';
	import { appLocalDataDir, join } from '@tauri-apps/api/path';
	import { untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { toast } from 'svelte-sonner';
	import { runMutation } from 'wellcrafted/query';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { commands } from '#lib/bindings.gen.ts';
	import { dayLabel, excerpt, formatDuration, matches } from '#lib/feed.ts';
	import { queryClient, recordingsMutations, recordingsQueries } from '#lib/queries.ts';
	import { type Listed, showResult } from '#lib/result.ts';
	import ToneIcon from '../../ToneIcon.svelte';
	import PageHeader from '../PageHeader.svelte';
	import { travelName } from '../RecordingRow.svelte';

	/** Rows on a page; a person can have 15,000 recordings. */
	const PAGE_SIZE = 50;

	/** What Status says and filters by. A recording that went fine has none. */
	const PROBLEMS = { failed: 'Failed', notext: 'No text', warning: 'Went another way', busy: 'Transcribing' } as const;
	type Problem = keyof typeof PROBLEMS;
	function problemOf(r: Listed): Problem | undefined {
		const shown = r.note && showResult(r.note);
		if (shown?.tone === 'busy') return 'busy';
		if (shown?.tone === 'bad') return 'failed';
		if (!r.text) return 'notext';
		if (shown?.tone === 'warn') return 'warning';
	}

	const list = createQuery(() => recordingsQueries.list());
	const all = $derived(list.data ?? []);

	let search = $state('');
	let only = $state<Problem[]>([]);
	let newestFirst = $state(true);
	let pageIndex = $state(0);
	const selected = new SvelteSet<string>();
	/** The row the keys act on; clicking a row makes it this one. */
	let activeId = $state<string>();
	/** The row whose transcript is open in its box. */
	let openId = $state<string>();

	/** The list arrives oldest first, and `filter` makes a new array to reverse. */
	const found = $derived.by(() => {
		const kept = all.filter((r) => matches(r.text, search) && (only.length === 0 || only.includes(problemOf(r)!)));
		return newestFirst ? kept.reverse() : kept;
	});
	const pageCount = $derived(Math.max(1, Math.ceil(found.length / PAGE_SIZE)));
	/** A page past the end (after a delete or a narrower search) shows the last. */
	const at = $derived(Math.min(pageIndex, pageCount - 1));
	const rows = $derived(found.slice(at * PAGE_SIZE, (at + 1) * PAGE_SIZE));
	const ticked = $derived(found.filter((r) => selected.has(r.id)));
	const pageTicked = $derived(rows.filter((r) => selected.has(r.id)).length);
	/** The recordings Home shows, whose rows move there and back on a change of page. */
	const newest = $derived(new Set(all.slice(-3).map((r) => r.id)));

	function when(r: Listed) {
		if (r.at === null) return r.id;
		const date = new Date(r.at);
		return `${dayLabel(date)}, ${date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
	}

	/** Show the recording `id` on its page, with the keys on it, and open its box if asked. */
	function reveal(id: string, open = false) {
		let index = found.findIndex((r) => r.id === id);
		if (index === -1 && all.some((r) => r.id === id)) {
			search = '';
			only = [];
			index = found.findIndex((r) => r.id === id);
		}
		if (index === -1) return;
		pageIndex = Math.floor(index / PAGE_SIZE);
		activeId = id;
		if (open) openId = id;
		requestAnimationFrame(() => document.querySelector(`[data-row="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' }));
	}

	// `?id=` from the pill or Home opens that recording once the list is here, then leaves the address.
	$effect(() => {
		const id = page.url.searchParams.get('id');
		if (!id || !list.data) return;
		untrack(() => reveal(id, true));
		void goto('/recordings', { replace: true, reset: false });
	});

	// One player for the table: a row's ▶ starts it, and another row's stops the first.
	const player = new Audio();
	player.preload = 'none';
	let playingId = $state<string>();
	let paused = $state(true);
	let progress = $state(0);
	$effect(() => {
		const tick = () => (progress = player.duration ? player.currentTime / player.duration : 0);
		const pause = () => (paused = true);
		const end = () => {
			paused = true;
			playingId = undefined;
		};
		player.addEventListener('timeupdate', tick);
		player.addEventListener('pause', pause);
		player.addEventListener('ended', end);
		return () => {
			player.pause();
			player.removeEventListener('timeupdate', tick);
			player.removeEventListener('pause', pause);
			player.removeEventListener('ended', end);
		};
	});
	async function play(id: string) {
		if (playingId === id && !paused) return player.pause();
		if (playingId !== id) {
			player.src = convertFileSrc(await join(await appLocalDataDir(), 'recordings', `${id}.webm`));
			playingId = id;
			progress = 0;
		}
		paused = false;
		await player.play().catch((error: Error) => {
			paused = true;
			playingId = undefined;
			toast.error('Could not play the recording', { description: error.message });
		});
	}

	async function copy(text: string, what: string) {
		await navigator.clipboard.writeText(text).then(
			() => toast.success(`${what} copied`),
			(error: Error) => toast.error('Could not copy', { description: error.message }),
		);
	}

	/** Transcribe `targets` again, asking first when it would replace text a person may have edited. */
	function transcribe(targets: Listed[]) {
		const go = async () => {
			selected.clear();
			for (const r of targets) {
				const asked = await runMutation(queryClient, recordingsMutations.transcribe, { id: r.id });
				if (asked.error) toastOnError(asked, 'Could not transcribe the recording again');
			}
		};
		if (!targets.some((r) => r.text)) return void go();
		const one = targets.length === 1;
		confirmationDialog.open({
			title: one ? 'Transcribe this recording again?' : `Transcribe ${targets.length} recordings again?`,
			description: `The new transcript replaces the text ${one ? 'here' : 'of each'}, including any edits.`,
			confirm: { text: 'Transcribe again' },
			onConfirm: go,
		});
	}

	function remove(targets: Listed[]) {
		const one = targets.length === 1;
		confirmationDialog.open({
			title: one ? 'Delete this recording?' : `Delete ${targets.length} recordings?`,
			description: `${one ? 'Its' : 'Their'} audio and transcript are deleted from this app's data folder.`,
			confirm: { text: 'Delete', variant: 'destructive' },
			// Refused while it is transcribed again (`worker.rs`): the callers leave those out.
			onConfirm: async () => {
				selected.clear();
				for (const r of targets) {
					const deleted = await runMutation(queryClient, recordingsMutations.delete, { id: r.id });
					if (deleted.error) toastOnError(deleted, 'Could not delete the recording');
				}
			},
		});
	}

	function keydown(event: KeyboardEvent) {
		// Keys typed into a field, pressed on a button, or meant for a menu or the box are theirs.
		if (event.target instanceof Element && event.target.closest('input, textarea, button, a, [role=menu], [role=dialog]')) return;
		const index = found.findIndex((r) => r.id === activeId);
		const active = found[index];
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault();
			const next = index === -1 ? rows[0] : found[index + (event.key === 'ArrowDown' ? 1 : -1)];
			if (next) reveal(next.id);
		} else if (event.key === 'Enter' && active) {
			event.preventDefault();
			openId = active.id;
		} else if (event.key === ' ' && active?.audio) {
			event.preventDefault();
			void play(active.id);
		} else if (event.key === 'c' && (event.metaKey || event.ctrlKey) && active?.text && !window.getSelection()?.toString()) {
			event.preventDefault();
			void copy(active.text, 'Transcript');
		}
	}

	async function showInFinder() {
		const { error } = await commands.filesReveal();
		if (error !== null) toast.error('Could not open the folder', { description: error });
	}
</script>

<svelte:head><title>Recordings · Whispering</title></svelte:head>
<svelte:window onkeydown={keydown} />

<div class="flex min-h-0 flex-1 flex-col">
	<div class="border-b px-6 pt-8 pb-5">
		<PageHeader title="Recordings" description="Everything you have dictated, kept on this device as files you can open." />
	</div>

	{#if list.isPending}
		<div class="flex flex-1 items-center justify-center"><Spinner /></div>
	{:else if list.isError}
		<p class="p-6 text-sm text-destructive">{list.error.message}</p>
	{:else if all.length === 0}
		<Empty.Root>
			<Empty.Header>
				<Empty.Media variant="icon"><ListIcon /></Empty.Media>
				<Empty.Title>No recordings yet</Empty.Title>
				<Empty.Description>Record from <a href="/">Home</a>, or press ⌘⇧; in any app.</Empty.Description>
			</Empty.Header>
		</Empty.Root>
	{:else}
		<!-- With rows ticked, what to do with them; otherwise search and the filter. -->
		<div class="flex min-h-14 flex-wrap items-center gap-2 px-6 py-3">
			{#if ticked.length > 0}
				<span class="text-sm font-medium tabular-nums">{ticked.length} selected</span>
				<Button variant="outline" size="sm" onclick={() => copy(ticked.filter((r) => r.text).map((r) => r.text).join('\n\n'), `${ticked.length} transcripts`)}>
					<ClipboardIcon /> Copy
				</Button>
				<Button variant="outline" size="sm" disabled={!ticked.some((r) => r.audio)} onclick={() => transcribe(ticked.filter((r) => r.audio && problemOf(r) !== 'busy'))}>
					<RotateCwIcon /> Transcribe again
				</Button>
				<Button variant="outline" size="sm" disabled={ticked.every((r) => problemOf(r) === 'busy')} onclick={() => remove(ticked.filter((r) => problemOf(r) !== 'busy'))}>
					<Trash2Icon /> Delete
				</Button>
				<Button variant="ghost" size="sm" onclick={() => selected.clear()}>Clear <XIcon /></Button>
			{:else}
				<Input type="search" placeholder="Search transcripts" aria-label="Search transcripts" class="h-8 w-44 lg:w-72" bind:value={search} oninput={() => (pageIndex = 0)} />
				<Popover.Root>
					<Popover.Trigger>
						{#snippet child({ props })}
							<Button {...props} variant="outline" size="sm" class="border-dashed">
								<CirclePlusIcon /> Status
								{#if only.length > 0}
									<Separator orientation="vertical" class="mx-1 h-4" />
									{#each only as key (key)}<Badge variant="secondary" class="rounded-sm px-1 font-normal">{PROBLEMS[key]}</Badge>{/each}
								{/if}
							</Button>
						{/snippet}
					</Popover.Trigger>
					<Popover.Content class="w-56 p-0" align="start">
						<Command.Root>
							<Command.List>
								<Command.Group>
									{#each Object.entries(PROBLEMS) as [key, label] (key)}
										{@const problem = key as Problem}
										{@const on = only.includes(problem)}
										<Command.Item
											onSelect={() => {
												only = on ? only.filter((p) => p !== problem) : [...only, problem];
												pageIndex = 0;
											}}
										>
											<div class={cn('flex size-4 items-center justify-center rounded-[4px] border', on ? 'border-primary bg-primary' : 'border-input [&_svg]:invisible')}>
												<CheckIcon class="size-3.5 text-primary-foreground" />
											</div>
											{label}
											<span class="ms-auto font-mono text-xs">{all.filter((r) => problemOf(r) === problem).length}</span>
										</Command.Item>
									{/each}
								</Command.Group>
							</Command.List>
						</Command.Root>
					</Popover.Content>
				</Popover.Root>
				{#if search || only.length}
					<Button variant="ghost" size="sm" onclick={() => ((search = ''), (only = []), (pageIndex = 0))}>Reset <XIcon /></Button>
				{/if}
			{/if}
			<Button variant="outline" size="sm" class="ms-auto hidden md:flex" onclick={showInFinder}><FolderOpenIcon /> Show in Finder</Button>
		</div>

		<div class="min-h-0 flex-1 overflow-y-auto px-6">
			<div class="rounded-md border">
				<Table.Root class="table-fixed">
					<Table.Header>
						<Table.Row>
							<Table.Head class="hidden w-10 sm:table-cell">
								<Checkbox
									checked={rows.length > 0 && pageTicked === rows.length}
									indeterminate={pageTicked > 0 && pageTicked < rows.length}
									onCheckedChange={(on) => rows.forEach((r) => (on ? selected.add(r.id) : selected.delete(r.id)))}
									aria-label="Select this page"
									class="translate-y-0.5"
								/>
							</Table.Head>
							<Table.Head class="w-11"><span class="sr-only">Play</span></Table.Head>
							<Table.Head class="hidden w-36 sm:table-cell lg:w-44">
								<Button variant="ghost" size="sm" class="-ms-3" onclick={() => ((newestFirst = !newestFirst), (pageIndex = 0))}>
									Recorded {#if newestFirst}<ArrowDownIcon />{:else}<ArrowUpIcon />{/if}
									<span class="sr-only">{newestFirst ? 'newest first' : 'oldest first'}</span>
								</Button>
							</Table.Head>
							<Table.Head>Transcript</Table.Head>
							<Table.Head class="hidden w-44 md:table-cell">Status</Table.Head>
							<Table.Head class="hidden w-20 sm:table-cell">Length</Table.Head>
							<Table.Head class="hidden w-20 sm:table-cell"><span class="sr-only">Copy</span></Table.Head>
							<Table.Head class="w-12"><span class="sr-only">More</span></Table.Head>
						</Table.Row>
					</Table.Header>
					<Table.Body>
						{#each rows as r (r.id)}
							{@const shown = r.note && showResult(r.note)}
							{@const problem = problemOf(r)}
							{@const playing = playingId === r.id}
							<Table.Row
								data-row={r.id}
								data-state={selected.has(r.id) ? 'selected' : undefined}
								class={cn('cursor-pointer', r.id === activeId && 'bg-muted/60 shadow-[inset_2px_0_0_var(--color-primary)]')}
								style="view-transition-name: {newestFirst && at === 0 && newest.has(r.id) ? travelName(r.id) : 'none'}"
								onclick={() => {
									activeId = r.id;
									openId = r.id;
								}}
							>
								<Table.Cell class="hidden sm:table-cell" onclick={(e) => e.stopPropagation()}>
									<Checkbox
										checked={selected.has(r.id)}
										onCheckedChange={(on) => (on ? selected.add(r.id) : selected.delete(r.id))}
										aria-label="Select this recording"
										class="translate-y-0.5"
									/>
								</Table.Cell>
								<Table.Cell class="pe-0" onclick={(e) => e.stopPropagation()}>
									{#if r.audio}
										<IconButton
											label={playing && !paused ? 'Pause' : 'Play'}
											variant={playing ? 'secondary' : 'ghost'}
											size="sm"
											class="rounded-full"
											onclick={() => {
												activeId = r.id;
												void play(r.id);
											}}
										>
											{#if playing && !paused}<PauseIcon />{:else}<PlayIcon />{/if}
										</IconButton>
									{/if}
								</Table.Cell>
								<Table.Cell class="hidden text-muted-foreground sm:table-cell">{when(r)}</Table.Cell>
								<Table.Cell class="min-w-0">
									<p class="mb-0.5 text-xs text-muted-foreground sm:hidden">{when(r)}</p>
									<Popover.Root open={r.id === openId} onOpenChange={(open) => (openId = open ? r.id : undefined)}>
										<Popover.Trigger>
											{#snippet child({ props })}
												<button {...props} class="-mx-2 -my-1 flex w-[calc(100%+1rem)] min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-muted">
													{#if shown?.tone === 'busy'}
														<span class="flex items-center gap-2 text-muted-foreground"><Spinner /> {shown.label}</span>
													{:else}
														{#if r.note?.original}<Badge variant="outline" class="shrink-0">Cleaned up</Badge>{/if}
														<span class={cn('min-w-0 truncate font-medium', !r.text && 'text-muted-foreground')}>
															{#if !r.text}
																No transcript
															{:else}
																{#each excerpt(r.text, search) as part}
																	{#if part.hit}<mark class="rounded-sm bg-yellow-500/30 text-inherit">{part.text}</mark>{:else}{part.text}{/if}
																{/each}
															{/if}
														</span>
													{/if}
												</button>
											{/snippet}
										</Popover.Trigger>
										<Popover.Content align="start" side="bottom" sideOffset={-36} class="w-[min(40rem,85vw)] p-3">
											<!-- The whole transcript to read and copy; with none, why, and the fix. -->
											<div class="flex flex-col gap-3">
												{#if !r.text && shown && shown.tone !== 'good' && shown.tone !== 'busy'}
													<p class="text-sm text-muted-foreground">
														<span class="font-medium text-foreground">{shown.label}.</span>
														{shown.detail}
														{#if shown.fix}
															<Button variant="link" size="sm" class="h-auto p-0" href={shown.fix.href}>{shown.fix.label}</Button>
														{/if}
													</p>
												{/if}
												<p class="max-h-[60vh] overflow-y-auto text-base whitespace-pre-wrap select-text {r.text ? '' : 'text-muted-foreground'}">
													{r.text || (shown?.tone === 'busy' ? 'Transcribing...' : 'No transcript.')}
												</p>
												{#if r.note?.original && shown?.tone !== 'busy'}
													<details class="text-sm text-muted-foreground">
														<summary class="cursor-pointer">The original, before cleanup</summary>
														<p class="mt-2 whitespace-pre-wrap select-text">{r.note.original}</p>
													</details>
												{/if}
												<div class="flex items-center gap-2">
													{#if r.audio && shown?.tone !== 'busy'}
														<Button variant="ghost" size="sm" class="-ms-2" onclick={() => transcribe([r])}>
															<RotateCwIcon /> {r.text ? 'Transcribe again' : 'Transcribe'}
														</Button>
													{/if}
													{#if r.note?.original && shown?.tone !== 'busy'}
														<CopyButton text={r.note.original} size="sm" variant="ghost" class="ms-auto">Copy original</CopyButton>
													{/if}
													{#if r.text}
														<CopyButton text={r.text} size="sm" variant="outline" class={r.note?.original ? '' : 'ms-auto'}>Copy</CopyButton>
													{/if}
												</div>
											</div>
										</Popover.Content>
									</Popover.Root>
									{#if playing}
										<div class="mt-1.5 h-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Played" aria-valuenow={Math.round(progress * 100)}>
											<div class="h-full bg-primary transition-[width] duration-200" style:width="{progress * 100}%"></div>
										</div>
									{/if}
								</Table.Cell>
								<Table.Cell class="hidden md:table-cell">
									{#if problem === 'notext' && !(shown && shown.tone !== 'good')}
										<span class="flex items-center gap-2">
											<ToneIcon tone="bad" class="size-4 shrink-0" />
											{r.audio ? 'No transcript' : 'No transcript and no audio'}
										</span>
									{:else if problem && problem !== 'busy' && shown}
										<Tooltip.Root>
											<Tooltip.Trigger>
												{#snippet child({ props })}
													<span {...props} class="flex w-fit max-w-full min-w-0 items-center gap-2">
														<ToneIcon tone={shown.tone} class="size-4 shrink-0" />
														<span class="truncate">{shown.label}</span>
													</span>
												{/snippet}
											</Tooltip.Trigger>
											{#if shown.detail}<Tooltip.Content class="max-w-72">{shown.detail}</Tooltip.Content>{/if}
										</Tooltip.Root>
									{/if}
								</Table.Cell>
								<Table.Cell class="hidden text-muted-foreground tabular-nums sm:table-cell">
									{r.note?.durationMs ? formatDuration(r.note.durationMs) : ''}
								</Table.Cell>
								<Table.Cell class="hidden p-1 sm:table-cell" onclick={(e) => e.stopPropagation()}>
									{#if r.text && shown?.tone !== 'busy'}<CopyButton text={r.text} size="sm" variant="ghost">Copy</CopyButton>{/if}
								</Table.Cell>
								<Table.Cell onclick={(e) => e.stopPropagation()}>
									<DropdownMenu.Root>
										<DropdownMenu.Trigger>
											{#snippet child({ props })}
												<Button {...props} variant="ghost" size="icon-sm" class="data-[state=open]:bg-muted"><EllipsisIcon /><span class="sr-only">More</span></Button>
											{/snippet}
										</DropdownMenu.Trigger>
										<DropdownMenu.Content align="end" class="w-44">
											<DropdownMenu.Item disabled={!r.audio || problem === 'busy'} onclick={() => transcribe([r])}>
												{r.text ? 'Transcribe again' : 'Transcribe'}
											</DropdownMenu.Item>
											<DropdownMenu.Separator />
											<DropdownMenu.Item variant="destructive" disabled={problem === 'busy'} onclick={() => remove([r])}>Delete</DropdownMenu.Item>
										</DropdownMenu.Content>
									</DropdownMenu.Root>
								</Table.Cell>
							</Table.Row>
						{:else}
							<Table.Row>
								<Table.Cell colspan={8} class="h-24 text-center text-muted-foreground">
									{search.trim() ? `No transcript matches "${search}".` : 'No recordings here.'}
								</Table.Cell>
							</Table.Row>
						{/each}
					</Table.Body>
				</Table.Root>
			</div>
		</div>

		<!-- Where this page sits in the whole, and the way to the others. -->
		<div class="flex flex-wrap items-center gap-x-6 gap-y-2 px-6 py-3 text-sm">
			<span class="text-muted-foreground tabular-nums">
				{#if found.length === 0}
					0 recordings
				{:else}
					{(at * PAGE_SIZE + 1).toLocaleString()}-{(at * PAGE_SIZE + rows.length).toLocaleString()} of {found.length.toLocaleString()}
					{found.length === 1 ? 'recording' : 'recordings'}
				{/if}
			</span>
			<span class="ms-auto hidden font-medium tabular-nums sm:inline">Page {at + 1} of {pageCount}</span>
			<div class="ms-auto flex items-center gap-1 sm:ms-0">
				<IconButton label="First page" variant="outline" size="sm" class="hidden sm:inline-flex" disabled={at === 0} onclick={() => (pageIndex = 0)}><ChevronsLeftIcon /></IconButton>
				<IconButton label="Previous page" variant="outline" size="sm" disabled={at === 0} onclick={() => (pageIndex = at - 1)}><ChevronLeftIcon /></IconButton>
				<IconButton label="Next page" variant="outline" size="sm" disabled={at >= pageCount - 1} onclick={() => (pageIndex = at + 1)}><ChevronRightIcon /></IconButton>
				<IconButton label="Last page" variant="outline" size="sm" class="hidden sm:inline-flex" disabled={at >= pageCount - 1} onclick={() => (pageIndex = pageCount - 1)}><ChevronsRightIcon /></IconButton>
			</div>
		</div>
	{/if}
</div>
