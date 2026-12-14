<!--
	Recordings, as one list by day, newest first: find a recording by its
	words, copy it, open it, and clear out a day at a time. Each row is its
	time, its words, and one action in a column every row and day heading
	shares (`ListRow`): Copy, a fix, or Transcribe. Each day heading ends in
	that column with Delete for the whole day, which asks first. A
	recording with words shows no result here; one with none says what
	became of it where its words would be.

	Clicking a row opens it (`RecordingDetail`): beside the list in a wide
	page, over the whole page in a narrow one. Select ticks rows and swaps
	the toolbar for what to do with them. The list is one scroll, drawn a
	hundred rows at a time as its end comes near, since a person can have
	15,000 recordings.

	`?id=` (from the pill and Home) opens that recording, then leaves the
	address. ↑ and ↓ move between rows (an open recording follows), Enter
	opens, Space plays, ⌘C copies, Escape closes.
-->
<script lang="ts">
	import { type Command, Button, IconButton, Input, List, ListLabel, Spinner, State, confirm, useKeyboard } from '@epicenter/ui';
	import { copyText, toastOnError } from '#lib/feedback.ts';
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
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { commands } from '#lib/bindings.gen.ts';
	import { groupByDay, matches } from '#lib/feed.ts';
	import { queryClient, recordingsMutations, recordingsQueries } from '#lib/queries.ts';
	import { isBusy, type Listed } from '#lib/result.ts';
	import CommandPalette from '../CommandPalette.svelte';
	import PageHeader from '../PageHeader.svelte';
	import ListRow from './ListRow.svelte';
	import RecordingDetail from './RecordingDetail.svelte';

	/** Rows drawn at first, and added each time the end of the list comes near. */
	const STEP = 100;
	/** The page's width, in pixels, from which an opened recording sits beside the list rather than over it. */
	const PANEL_FROM = 768;

	const list = createQuery(() => recordingsQueries.list());
	const all = $derived(list.data ?? []);

	let search = $state('');
	let rows = $state<List>();
	// No set outside Select mode. Inside it the list replaces the set after each tick.
	let selected = $state.raw<ReadonlySet<string>>();
	const selecting = $derived(selected !== undefined);
	/** The row the keys act on; clicking a row makes it this one. */
	let activeId = $state<string>();
	/** The recording that is open. */
	let openId = $state<string>();
	/** How many rows are drawn. */
	let limit = $state(STEP);
	let width = $state(0);
	let scroller = $state<HTMLElement>();

	/** The list arrives oldest first, and `filter` makes a new array to reverse. */
	const found = $derived(all.filter((r) => matches(r.text, search)).reverse());
	const days = $derived(groupByDay(found));
	/** The days as drawn: every one whole until `limit` rows, the last cut there. */
	const drawn = $derived.by(() => {
		let left = limit;
		const out: { label: string; items: Listed[]; rows: Listed[] }[] = [];
		for (const day of days) {
			if (left <= 0) break;
			out.push({ ...day, rows: day.items.slice(0, left) });
			left -= day.items.length;
		}
		return out;
	});
	const ticked = $derived(selected?.size ? found.filter((r) => selected?.has(r.id)) : []);
	const transcripts = $derived(ticked.map(r => r.text).filter(Boolean));
	const selectedAudio = $derived(ticked.filter(r => r.audio && !(r.note && isBusy(r.note))));
	function copySelected() {
		return copyText(transcripts.join('\n\n'), transcripts.length === 1 ? 'Transcript' : `${transcripts.length} transcripts`);
	}
	/** The recordings Home shows, whose rows move there and back on a change of page. */
	const newest = $derived(new Set(all.slice(-3).map((r) => r.id)));
	/** Looked up in the whole list, so a narrower search leaves it open. */
	const opened = $derived(openId === undefined ? undefined : all.find((r) => r.id === openId));
	const wide = $derived(width >= PANEL_FROM);
	/** Whether the open recording covers the page, which then takes no keys or clicks. */
	const covered = $derived(opened !== undefined && !wide);
	// Follow the keyboard cursor in the reader, except when picking rows for a bulk action.
	function move(id: string | undefined) {
		activeId = id;
		if (id && openId && !selecting) openId = id;
	}

	function press(id: string) {
		if (!selected) {
			openId = id;
			return;
		}
		const next = new Set(selected);
		if (!next.delete(id)) next.add(id);
		selected = next;
	}

	/** Draw the recording `id`, put the keys on it and open it. */
	async function reveal(id: string) {
		let index = found.findIndex((r) => r.id === id);
		if (index === -1 && all.some((r) => r.id === id)) {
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
			const ms = all.find((r) => r.id === playingId)?.note?.durationMs;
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
					: ((all.find((r) => r.id === playingId)?.note?.durationMs ?? 0) / 1000);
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
			description: one
				? "Its audio and transcript are deleted from this app's data folder."
				: "Their audio and transcripts are deleted from this app's data folder.",
			confirm: 'Delete',
		});
		if (!yes) return;
		// Rust refuses one being transcribed (`worker.rs`), and its answer is the toast.
		if (selected) selected = new Set();
		for (const r of targets) {
			const deleted = await runMutation(queryClient, recordingsMutations.delete, { id: r.id });
			if (deleted.error) toastOnError(deleted, 'Could not delete the recording');
		}
	}

	useKeyboard({ Esc: () => void close() }, { lane: 'view', when: () => openId !== undefined });

	function keydown(event: KeyboardEvent) {
		if (event.defaultPrevented || covered) return;
		const target = event.target instanceof Element ? event.target : undefined;
		if (target?.closest('input, textarea, dialog, [role=menu], [role=dialog], [role=alertdialog], a, button:not([data-recording])')) return;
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
		if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'c') return;
		const active = found.find(r => r.id === activeId);
		if (!active) return;
		if (event.key === 'Enter' && !target?.closest('button')) {
			event.preventDefault();
			press(active.id);
		} else if (event.key === ' ') {
			event.preventDefault();
			if (active.audio) void play(active.id);
		} else if (event.key === 'c' && (event.metaKey || event.ctrlKey) && active.text && !window.getSelection()?.toString()) {
			event.preventDefault();
			void copyText(active.text);
		}
	}

	async function showInFinder() {
		const { error } = await commands.filesReveal();
		if (error !== null) toast.error('Could not open the folder', { description: error });
	}

	// On a narrow screen the reader can cover the checked rows. Keep the
	// selection for when the list returns, but never act on it while hidden.
	const targets = $derived.by(() => {
		if (selecting) return covered ? [] : ticked;
		return opened ? [opened] : [];
	});
	const scope = $derived(JSON.stringify([selecting, ...targets.map(r => r.id)]));
	const local = $derived.by(() => {
		const items: Command[] = [];
		const chosen = targets;
		if (!chosen.length) return items;
		const target = selecting ? undefined : opened;
		const busy = target?.note && isBusy(target.note);
		const label = (count: number) => target ? 'open recording' : `${count} selected recording${count === 1 ? '' : 's'}`;
		if (target?.audio) {
			const playing = playingId === target.id && !paused;
			items.push({ id: 'play', label: playing ? 'Pause open recording' : 'Play open recording', run: () => play(target.id) });
		}
		if (target ? target.text && !busy : transcripts.length) {
			items.push({ id: 'copy', label: target ? 'Copy open transcript' : 'Copy selected transcripts', run: target ? () => copyText(target.text) : copySelected });
		}
		const audio = selecting ? selectedAudio : chosen.filter(r => r.audio);
		if (audio.length && !busy) {
			items.push({ id: 'transcribe', label: `Transcribe ${label(audio.length)}${audio.some(r => r.text) ? ' again' : ''}`, run: () => transcribe(audio) });
		}
		items.push({ id: 'delete', label: `Delete ${label(chosen.length)}`, run: () => remove(chosen) });
		return items;
	});
</script>

<CommandPalette {local} {scope} />

<svelte:head><title>Recordings · Whispering</title></svelte:head>
<svelte:window onkeydown={keydown} />

<!-- The page's width places an opened recording: beside the list, or over the whole page. -->
<div class="@container/page relative flex min-h-0 flex-1 flex-col" bind:clientWidth={width}>
	<div class="border-b px-6 pt-8 pb-5" inert={covered}>
		<PageHeader title="Recordings" description="Everything you have dictated, kept on this device as files you can open." />
	</div>

	{#if list.isPending}
		<div class="flex flex-1 items-center justify-center"><Spinner /></div>
	{:else if list.isError}
		<p class="p-6 text-sm text-destructive">{list.error.message}</p>
	{:else if all.length === 0}
		<State kind="empty" pane title="No recordings yet">
			Record from <a class="underline underline-offset-4 hover:text-foreground" href="/">Home</a>, or press ⌘⇧; in any app.
		</State>
	{:else}
		<!-- While selecting, what to do with the ticked rows; otherwise search. -->
		<div class="flex flex-wrap items-center gap-(--control-gap) px-6 py-3" inert={covered}>
			{#if selecting}
				<span class="text-sm font-medium tabular-nums">{ticked.length.toLocaleString()} selected</span>
				<Button disabled={!transcripts.length} onclick={copySelected}>
					<ClipboardIcon /> Copy
				</Button>
				<Button disabled={!selectedAudio.length} onclick={() => transcribe(selectedAudio)}>
					<RotateCwIcon /> Transcribe again
				</Button>
				<Button disabled={ticked.length === 0} onclick={() => remove(ticked)}><Trash2Icon /> Delete</Button>
				<Button variant="plain" class="ms-auto" onclick={() => (selected = undefined)}>Done</Button>
			{:else}
				<Input
					type="search"
					placeholder="Search transcripts"
					aria-label="Search transcripts"
					class="min-w-0 flex-1 text-sm @2xl/page:max-w-72"
					bind:value={search}
					oninput={() => {
						limit = STEP;
						scroller?.scrollTo({ top: 0 });
					}}
				/>
				<IconButton label="Show in Finder" class="ms-auto hidden @2xl/page:inline-flex" onclick={showInFinder}>
					<FolderOpenIcon />
				</IconButton>
				<Button onclick={() => (selected = new Set())}>Select</Button>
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
					label="Recordings"
					variant="table"
					narrow="wrap"
					bind:cursor={() => activeId, move}
					bind:ticked={selected}
				>
					{#each drawn as day (day.label)}
						{@const count = day.items.length}
						<ListLabel {count}>
							{day.label}
							{#snippet action()}
								<IconButton
									label="Delete {count.toLocaleString()} {count === 1 ? 'recording' : 'recordings'} from {day.label}"
									class="text-muted-foreground hover:text-destructive"
									onclick={() => remove(day.items, day.label)}
								>
									<Trash2Icon />
								</IconButton>
							{/snippet}
						</ListLabel>
						{#each day.rows as r (r.id)}
							<ListRow
								recording={r}
								{search}
								opened={r.id === openId}
								{selecting}
								travel={newest.has(r.id)}
								onopen={() => press(r.id)}
								ontranscribe={() => transcribe([r])}
							/>
						{/each}
					{/each}
				</List>
				{#if found.length > limit}
					{#key limit}<div class="h-px" {@attach more}></div>{/key}
				{/if}
				{#if search.trim()}
					<p class="py-4 text-center text-sm text-muted-foreground tabular-nums">
						{found.length.toLocaleString()} of {all.length.toLocaleString()}
						{all.length === 1 ? 'recording matches' : 'recordings match'} "{search.trim()}"
					</p>
				{/if}
			</div>

			{#if opened}
				<RecordingDetail
					recording={opened}
					full={!wide}
					playing={playingId === opened.id && !paused}
					progress={playingId === opened.id ? progress : 0}
					onplay={() => play(opened.id)}
					ontranscribe={() => transcribe([opened])}
					ondelete={() => remove([opened])}
					onclose={close}
					class={wide ? 'w-80 shrink-0 border-s @4xl/page:w-96' : 'absolute inset-0 z-20'}
				/>
			{/if}
		</div>
	{/if}
</div>
