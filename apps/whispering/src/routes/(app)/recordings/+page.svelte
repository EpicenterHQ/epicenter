<!-- One History page. Recordings and Saved text share a search, a keyboard
	cursor and a reader. Only recordings support bulk actions. Old links from
	the pill and command palette still open /recordings?id= and ?kept. -->
<script lang="ts">
	import { type Command, Button, runCommand, Input, List, ListLabel, Spinner, State, ToggleGroup, confirm, useKeyboard } from '@epicenter/ui';
	import { copies, toastOnError } from '#lib/feedback.ts';
	import ClipboardIcon from '@lucide/svelte/icons/clipboard';
	import FolderOpenIcon from '@lucide/svelte/icons/folder-open';
	import RotateCwIcon from '@lucide/svelte/icons/rotate-cw';
	import Trash2Icon from '@lucide/svelte/icons/trash-2';
	import { createQuery } from '@tanstack/svelte-query';
	import { convertFileSrc } from '@tauri-apps/api/core';
	import { appLocalDataDir, join } from '@tauri-apps/api/path';
	import { tick, untrack } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { runMutation } from 'wellcrafted/query';
	import { afterNavigate, goto } from '$app/navigation';
	import { page } from '$app/state';
	import { commands } from '#lib/bindings.gen.ts';
	import { groupByDay, savedTextRow, searchHistory, isRecording, type HistoryItem } from '#lib/feed.ts';
	import { dictationsQueries, queryClient, recordingsMutations, recordingsQueries } from '#lib/queries.ts';
	import { isBusy, type Listed } from '#lib/result.ts';
	import DictationEditor from '../DictationEditor.svelte';
	import CommandPalette from '../CommandPalette.svelte';
	import PageHeader from '../PageHeader.svelte';
	import ListRow from './ListRow.svelte';
	import HistoryDetail from './HistoryDetail.svelte';
	import MoreActions from './MoreActions.svelte';

	/** Rows drawn at first, and added each time the end of the list comes near. */
	const STEP = 100;
	/** The page's width, in pixels, from which an opened recording sits beside the list rather than over it. */
	const PANEL_FROM = 768;

	// An inactive tab can finish loading before the first read of its data.
	// Track both results from the start, including success after a pending read.
	const notifyOnChangeProps = 'all';
	const list = createQuery(() => ({ ...recordingsQueries.list(), notifyOnChangeProps }));
	const saved = createQuery(() => ({ ...dictationsQueries.list(), staleTime: 0, notifyOnChangeProps }));
	const recordings = $derived(list.data ?? []);
	const newestFirst = $derived(recordings.slice().reverse());
	const passages = $derived((saved.data ?? []).map(savedTextRow));
	const showSaved = $derived(page.url.searchParams.has('kept') && !page.url.searchParams.has('id'));
	const tabLabel = $derived(showSaved ? 'Saved text' : 'Recordings');
	let editor: DictationEditor;

	let search = $state('');
	let previousQuery: string | undefined;
	const searching = $derived(!!search.trim());
	let rows = $state<List>();
	// No set outside Select mode. Inside it the list replaces the set after each tick.
	let selected = $state.raw<ReadonlySet<string>>();
	const selecting = $derived(selected !== undefined);
	/** The row the keys act on; clicking a row makes it this one. */
	let activeId = $state<string>();
	/** The item open in the reader. */
	let openId = $state<string>();
	/** How many rows are drawn. */
	let limit = $state(STEP);
	let width = $state(0);
	let scroller = $state<HTMLElement>();

	const all = $derived<HistoryItem[]>(showSaved ? passages : newestFirst);
	const matchingRecordings = $derived(searchHistory(newestFirst, search));
	const matchingText = $derived(searchHistory(passages, search));
	const found = $derived<HistoryItem[]>(showSaved ? matchingText : matchingRecordings);
	const otherMatches = $derived(showSaved ? matchingRecordings.length : matchingText.length);
	const options = $derived([
		{ value: 'recordings', label: searching && list.data ? `Recordings · ${matchingRecordings.length}` : 'Recordings' },
		{ value: 'saved', label: searching && saved.data ? `Saved text · ${matchingText.length}` : 'Saved text' },
	]);
	const days = $derived(groupByDay(found));
	/** The days as drawn: every one whole until `limit` rows, the last cut there. */
	const drawn = $derived.by(() => {
		let left = limit;
		const out: { label: string; items: HistoryItem[]; rows: HistoryItem[] }[] = [];
		for (const day of days) {
			if (left <= 0) break;
			out.push({ ...day, rows: day.items.slice(0, left) });
			left -= day.items.length;
		}
		return out;
	});
	const ticked = $derived(!showSaved && selected?.size ? matchingRecordings.filter((r) => selected?.has(r.id)) : []);
	const checkedCopy = $derived(copies.selected(ticked));
	/** The recordings Home shows, whose rows move there and back on a change of page. */
	const newest = $derived(new Set(recordings.slice(-3).map((r) => r.id)));
	/** Looked up in the whole list, so a narrower search leaves it open. */
	const opened = $derived(openId === undefined ? undefined : all.find((r) => r.id === openId));
	const focused = $derived(found.find(r => r.id === activeId));
	const target = $derived(opened ?? focused);
	const copy = $derived(selecting ? checkedCopy : target && copies.text(target));
	let reader = $state<HistoryDetail>();
	// Opening the palette moves focus to its search box and can collapse the selection.
	let passage = $state('');
	const audio = $derived(ticked.filter(r => r.audio && !(r.note && isBusy(r.note))));
	const scope = $derived(JSON.stringify([showSaved, selecting, opened?.id, selecting
		? ticked.map(r => [r.id, r.note?.status])
		: [target?.id, target && (isRecording(target) ? target.note?.status : target.kept.version)]]));
	const local = $derived.by(() => {
		const items: Command[] = [];
		if (selecting) {
			if (covered || !ticked.length) return items;
			const label = (n: number) => n + ' selected recording' + (n === 1 ? '' : 's');
			const selected = ticked;
			const playable = audio;
			items.push(checkedCopy);
			if (playable.length) items.push({
				id: 'transcribe', label: 'Transcribe ' + label(playable.length) + (playable.some(r => r.text) ? ' again' : ''),
				run: () => transcribe(playable),
			});
			items.push({ id: 'delete', label: 'Delete ' + label(selected.length), run: () => remove(selected) });
			return items;
		}
		const item = target;
		if (!item) return items;
		const words = opened ? passage : '';
		const when = item.at === null ? item.text.slice(0, 32)
			: new Date(item.at).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
		const current = copies.text(item, words);
		if (!current.disabled) {
			items.push({ ...current, label: current.label + ' · ' + when });
			if (isRecording(item) || words) {
				const at = isRecording(item) ? item.at : item.kept.recordedAt ?? null;
				items.push({ id: 'save-text', label: words ? 'Save selection…' : 'Save text…',
					run: () => editor.open({ body: words || item.text, at }) });
			}
		}
		const original = isRecording(item) && copies.original(item);
		if (original) items.push({ ...original, label: original.label + ' · ' + when });
		if (!opened) return items;
		if (!isRecording(item)) {
			items.push({ id: 'edit', label: 'Edit saved text…', run: () => editor.open(item.kept) },
				{ id: 'delete', label: 'Delete saved text…', run: () => editor.open(item.kept, true) });
			return items;
		}
		if (item.note && isBusy(item.note)) return items;
		if (item.audio) {
			const playing = playingId === item.id && !paused;
			items.push({ id: 'play', label: playing ? 'Pause open recording' : 'Play open recording', run: () => play(item.id) },
				{ id: 'transcribe', label: item.text ? 'Transcribe open recording again' : 'Transcribe open recording', run: () => transcribe([item]) });
		}
		items.push({ id: 'delete', label: 'Delete open recording', run: () => remove([item]) });
		return items;
	});
	const wide = $derived(width >= PANEL_FROM);
	/** Whether the open recording covers the page, which then takes no keys or clicks. */
	const covered = $derived(opened !== undefined && !wide);
	// Follow the keyboard cursor in the reader, except when picking rows for a bulk action.
	function move(id: string | undefined) {
		activeId = id;
		if (id && opened && !selecting) openId = id;
	}

	function startSelecting() {
		openId = undefined;
		selected = new Set();
	}

	function press(item: HistoryItem) {
		const id = item.id;
		if (!selected) {
			openId = id;
			return;
		}
		const next = new Set(selected);
		if (!next.delete(id)) next.add(id);
		selected = next;
	}

	/** Draw the item `id`, put the keys on it and open it. */
	async function reveal(id: string) {
		selected = undefined;
		let index = found.findIndex((r) => r.id === id);
		if (index === -1 && all.some((r) => r.id === id)) {
			if (showSaved) previousQuery = search;
			search = '';
			index = found.findIndex((r) => r.id === id);
		}
		if (index === -1) return;
		if (index >= limit) limit = Math.ceil((index + 1) / STEP) * STEP;
		activeId = id;
		openId = id;
		await tick();
		rows?.focusRow(id);
	}

	function switchTab(saved: boolean) {
		return goto(saved ? '/recordings?kept' : '/recordings', { replace: true, reset: false });
	}

	async function viewSaved(id: string) {
		await switchTab(true);
		await reveal(`kept:${id}`);
	}

	afterNavigate(({ from, to }) => {
		if (from?.url.searchParams.has('kept') === to?.url.searchParams.has('kept')) return;
		selected = undefined;
		activeId = undefined;
		if (previousQuery !== undefined) {
			search = previousQuery;
			previousQuery = undefined;
		}
		if (!to?.url.searchParams.has('id')) openId = undefined;
		player.pause();
		limit = STEP;
		scroller?.scrollTo({ top: 0 });
	});

	/** Close the open recording, and give the keys back to its row. */
	async function close() {
		openId = undefined;
		await tick();
		if (activeId) rows?.focusRow(activeId);
	}

	// `?id=` from the pill or Home opens that recording once the list is here, then leaves the address.
	$effect(() => {
		const id = page.url.searchParams.get('id');
		if (!id || !list.data) return;
		untrack(() => reveal(id));
		void goto('/recordings', { replace: true, reset: false });
	});

	/**
	 * Draw the next rows as the end of the list comes near. The sentinel is
	 * made anew for each step, so a window tall enough to still show it after
	 * the rows it added asks again.
	 */
	function more(node: HTMLElement) {
		const observer = new IntersectionObserver(
			([entry]) => {
				if (entry?.isIntersecting) limit += STEP;
			},
			{ root: scroller, rootMargin: '600px' },
		);
		observer.observe(node);
		return () => observer.disconnect();
	}

	// One player for the page: Space on a row or ▶ on the open recording starts it, and another recording stops the first.
	const player = new Audio();
	player.preload = 'none';
	let playingId = $state<string>();
	let paused = $state(true);
	let progress = $state(0);
	$effect(() => {
		const durationOf = () => {
			if (Number.isFinite(player.duration) && player.duration > 0) return player.duration;
			const ms = recordings.find((r) => r.id === playingId)?.note?.durationMs;
			return ms ? ms / 1000 : 0;
		};
		const tick = () => {
			const total = durationOf();
			progress = total > 0 ? Math.min(1, player.currentTime / total) : 0;
		};
		const pause = () => (paused = true);
		const end = () => {
			paused = true;
			progress = 0;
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
	$effect(() => {
		if (paused) return;
		let frame = 0;
		const step = () => {
			const total =
				Number.isFinite(player.duration) && player.duration > 0
					? player.duration
					: ((recordings.find((r) => r.id === playingId)?.note?.durationMs ?? 0) / 1000);
			if (total > 0) progress = Math.min(1, player.currentTime / total);
			frame = requestAnimationFrame(step);
		};
		frame = requestAnimationFrame(step);
		return () => cancelAnimationFrame(frame);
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

	/** Transcribe `targets` again, asking first when it would replace text a person may have edited. */
	async function transcribe(targets: Listed[]) {
		const go = async () => {
			if (selected) selected = new Set();
			for (const r of targets) {
				const asked = await runMutation(queryClient, recordingsMutations.transcribe, { id: r.id });
				if (asked.error) toastOnError(asked, 'Could not transcribe the recording again');
			}
		};
		if (!targets.some((r) => r.text)) return void go();
		const one = targets.length === 1;
		const yes = await confirm({
			title: one ? 'Transcribe this recording again?' : `Transcribe ${targets.length} recordings again?`,
			description: `The new transcript replaces the text ${one ? 'here' : 'of each'}, including any edits.`,
			confirm: 'Transcribe again',
		});
		if (yes) await go();
	}

	/** Delete `targets` once the person says so. `day` names the day they are all of, for its heading's Delete. */
	async function remove(targets: Listed[], day?: string) {
		const one = targets.length === 1;
		const count = `${targets.length.toLocaleString()} ${one ? 'recording' : 'recordings'}`;
		const yes = await confirm({
			title: day ? `Delete ${count} from ${day}?` : one ? 'Delete this recording?' : `Delete ${count}?`,
			description: 'This deletes the audio and transcripts. Your saved text stays on this device.',
			confirm: 'Delete',
		});
		if (!yes) return;
		// Rust refuses one being transcribed (`worker.rs`), and its answer is the toast.
		selected = undefined;
		for (const r of targets) {
			const deleted = await runMutation(queryClient, recordingsMutations.delete, { id: r.id });
			if (deleted.error) toastOnError(deleted, 'Could not delete the recording');
		}
	}

	useKeyboard({ Esc: () => void close() }, { lane: 'view', when: () => opened !== undefined });

	function keydown(event: KeyboardEvent) {
		if (event.defaultPrevented) return;
		const target = event.target instanceof Element ? event.target : undefined;
		if (target?.closest('input, textarea, [contenteditable], dialog, [role=menu], [role=dialog], [role=alertdialog], a')) return;
		if (event.key === 'c' && (event.metaKey || event.ctrlKey) && !window.getSelection()?.toString() && copy && !copy.disabled) {
			event.preventDefault();
			runCommand(copy);
			return;
		}
		if (covered || target?.closest('button:not([data-recording])')) return;
		// The list handles movement and Enter on a focused row. A mouse click
		// can leave focus on the window, especially in the native webview.
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			const id = rows?.rowAt(!activeId ? 'first' : event.key === 'ArrowDown' ? 'next' : 'previous');
			if (id) {
				event.preventDefault();
				rows?.focusRow(id);
			}
			return;
		}
		if (event.key !== 'Enter' && event.key !== ' ') return;
		const active = focused;
		if (!active) return;
		if (event.key === 'Enter' && !target?.closest('button')) {
			event.preventDefault();
			press(active);
		} else if (event.key === ' ') {
			event.preventDefault();
			if (isRecording(active) && active.audio) void play(active.id);
		}
	}

	async function showInFinder() {
		const { error } = await (showSaved ? commands.dictationsReveal() : commands.filesReveal());
		if (error !== null) toast.error('Could not open the folder', { description: error });
	}
</script>

<svelte:head><title>History · Whispering</title></svelte:head>
<svelte:window onkeydown={keydown} onfocus={() => void saved.refetch()} />
<CommandPalette {local} {scope} onopening={() => { passage = reader?.readSelection() ?? ''; }} />
<DictationEditor bind:this={editor} onview={viewSaved} />

<!-- The page's width places an opened recording: beside the list, or over the whole page. -->
<div class="@container/page relative flex min-h-0 flex-1 flex-col" bind:clientWidth={width}>
	<div class="border-b px-6 pt-8 pb-5" inert={covered}>
		<PageHeader title="History" description={showSaved ? 'Saved text stays here even if you delete the recording.' : 'Open a recording to play it or save part of the transcript.'}>
			<ToggleGroup
				label="History"
				{options}
				bind:value={() => showSaved ? 'saved' : 'recordings', (value) => void switchTab(value === 'saved')}
			/>
		</PageHeader>
	</div>

	{#if !showSaved && list.isError}
		<p class="px-6 pt-3 text-sm text-destructive">{list.error.message}</p>
	{/if}
	{#if saved.isError}
		<p class="px-6 pt-3 text-sm text-destructive">Could not read saved text. {saved.error.message}</p>
	{/if}
	{#if !all.length && (showSaved ? saved.isPending : list.isPending)}
		<div class="flex flex-1 items-center justify-center"><Spinner /></div>
	{:else}
		<!-- While selecting, what to do with the ticked rows; otherwise search. -->
		<div class="flex min-h-14 flex-wrap items-center gap-(--control-gap) px-6 py-3" inert={covered}>
			{#if selecting}
				<span class="text-sm font-medium tabular-nums">{ticked.length.toLocaleString()} selected</span>
				<Button command={checkedCopy}>
					<ClipboardIcon /> {checkedCopy.label}
				</Button>
				<Button disabled={!audio.length} onclick={() => transcribe(audio)}>
					<RotateCwIcon /> Transcribe again
				</Button>
				<Button disabled={ticked.length === 0} onclick={() => remove(ticked)}><Trash2Icon /> Delete</Button>
				<Button variant="plain" class="ms-auto" onclick={() => (selected = undefined)}>Done</Button>
			{:else}
				<Input
					type="search"
					placeholder="Search history"
					aria-label="Search history"
					class="min-w-0 flex-1 text-sm @2xl/page:max-w-72"
					bind:value={search}
					oninput={() => {
						previousQuery = undefined;
						limit = STEP;
						scroller?.scrollTo({ top: 0 });
					}}
				/>
				<Button aria-label={showSaved ? 'Open saved text folder' : 'Open recordings folder'} class="ms-auto" onclick={showInFinder}><FolderOpenIcon /> Open folder</Button>
				{#if !showSaved && found.length}
					<Button aria-label="Select recordings" onclick={startSelecting}>Select</Button>
				{/if}
			{/if}
		</div>

		<div class="flex min-h-0 flex-1">
			<div
				class="min-h-0 min-w-0 flex-1 overflow-y-auto scroll-pt-10 px-6 pb-6 [--list-title:4.5rem]
					[&_.list-label]:sticky [&_.list-label]:top-0 [&_.list-label]:z-10 [&_.list-label]:bg-background"
				bind:this={scroller}
				inert={covered}
			>
				<List
					bind:this={rows}
					label={tabLabel}
					variant="table"
					narrow="wrap"
					bind:cursor={() => activeId, move}
					bind:ticked={selected}
				>
					{#each drawn as day (day.label)}
						{@const targets = day.items.filter(isRecording)}
						{@const count = targets.length}
						<ListLabel count={day.items.length}>
							{day.label}
							{#snippet action()}
								{#if count}
									<MoreActions
										label={`Actions for ${day.label}`}
										actions={[{
											label: `Delete ${count.toLocaleString()} ${count === 1 ? 'recording' : 'recordings'} from ${day.label}…`,
											run: () => remove(targets, day.label),
											danger: true,
										}]}
									/>
								{/if}
							{/snippet}
						</ListLabel>
						{#each day.rows as r (r.id)}
							<ListRow
								item={r}
								{search}
								opened={r.id === openId}
								{selecting}
								travel={newest.has(r.id)}
								onopen={() => press(r)}
								ontranscribe={isRecording(r) ? () => transcribe([r]) : undefined}
							/>
						{/each}
					{/each}
				</List>
				{#if found.length > limit}
					{#key limit}<div class="h-px" {@attach more}></div>{/key}
				{/if}
				{#if !searching && !all.length && showSaved && !saved.isError}
					<State kind="empty" pane title="No saved text yet">
						Open a transcript in <a class="underline underline-offset-4" href="/recordings">Recordings</a> and choose Save text.
					</State>
				{:else if !searching && !all.length && !selecting && !saved.isError && !list.isError}
					<State kind="empty" pane title="No recordings yet">
						Record from <a class="underline underline-offset-4 hover:text-foreground" href="/">Home</a>, or press ⌘⇧; in any app.
					</State>
				{:else if searching && !found.length && !(showSaved ? saved.isError : list.isError)}
					<div class="py-8 text-center text-sm text-muted-foreground">
						<p>No matches in {tabLabel}.</p>
						{#if otherMatches}
							<Button variant="plain" onclick={() => switchTab(!showSaved)}>
								Show {otherMatches} {otherMatches === 1 ? 'match' : 'matches'} in {showSaved ? 'Recordings' : 'Saved text'}
							</Button>
						{/if}
					</div>
				{/if}
			</div>

			{#if opened}
				{#key opened.id}
					<HistoryDetail
						bind:this={reader}
						item={opened}
						full={!wide}
						playing={playingId === opened.id && !paused}
						progress={playingId === opened.id ? progress : 0}
						onedit={(draft, deleting) => editor.open(draft, deleting)}
						onplay={() => play(opened.id)}
						ontranscribe={(r) => transcribe([r])}
						ondelete={(r) => remove([r])}
						onclose={close}
						class={wide ? 'w-80 shrink-0 border-s @4xl/page:w-96' : 'absolute inset-0 z-20'}
					/>
				{/key}
			{/if}
		</div>
	{/if}
</div>
