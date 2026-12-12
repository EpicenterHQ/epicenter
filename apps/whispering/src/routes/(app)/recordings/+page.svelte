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
	import { Button, IconButton, Input, Spinner, State } from '@epicenter/ui';
	import { confirmationDialog } from '#lib/components/ui/confirmation-dialog/index.ts';
	import { toastOnError } from '#lib/components/ui/toast-on-error/index.ts';
	import ClipboardIcon from '@lucide/svelte/icons/clipboard';
	import FolderOpenIcon from '@lucide/svelte/icons/folder-open';
	import RotateCwIcon from '@lucide/svelte/icons/rotate-cw';
	import Trash2Icon from '@lucide/svelte/icons/trash-2';
	import { createQuery } from '@tanstack/svelte-query';
	import { convertFileSrc } from '@tauri-apps/api/core';
	import { appLocalDataDir, join } from '@tauri-apps/api/path';
	import { tick, untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { toast } from 'svelte-sonner';
	import { runMutation } from 'wellcrafted/query';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { commands } from '#lib/bindings.gen.ts';
	import { groupByDay, matches } from '#lib/feed.ts';
	import { queryClient, recordingsMutations, recordingsQueries } from '#lib/queries.ts';
	import type { Listed } from '#lib/result.ts';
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
	let selecting = $state(false);
	const selected = new SvelteSet<string>();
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
	const ticked = $derived(found.filter((r) => selected.has(r.id)));
	/** The recordings Home shows, whose rows move there and back on a change of page. */
	const newest = $derived(new Set(all.slice(-3).map((r) => r.id)));
	/** Looked up in the whole list, so a narrower search leaves it open. */
	const opened = $derived(openId === undefined ? undefined : all.find((r) => r.id === openId));
	const wide = $derived(width >= PANEL_FROM);
	/** Whether the open recording covers the page, which then takes no keys or clicks. */
	const covered = $derived(opened !== undefined && !wide);
	/** The row in the tab order: the active one, else the first. */
	const focusId = $derived(activeId ?? found[0]?.id);

	function rowButton(id: string) {
		return document.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`);
	}

	/** Draw the recording `id`, put the keys on it and scroll to it, opening it if asked. */
	async function reveal(id: string, open = false) {
		let index = found.findIndex((r) => r.id === id);
		if (index === -1 && all.some((r) => r.id === id)) {
			search = '';
			index = found.findIndex((r) => r.id === id);
		}
		if (index === -1) return;
		if (index >= limit) limit = Math.ceil((index + 1) / STEP) * STEP;
		activeId = id;
		if (open) openId = id;
		await tick();
		const row = rowButton(id);
		row?.scrollIntoView({ block: 'nearest' });
		row?.focus({ preventScroll: true });
	}

	/** Close the open recording, and give the keys back to its row. */
	async function close() {
		openId = undefined;
		await tick();
		if (activeId) rowButton(activeId)?.focus({ preventScroll: true });
	}

	// `?id=` from the pill or Home opens that recording once the list is here, then leaves the address.
	$effect(() => {
		const id = page.url.searchParams.get('id');
		if (!id || !list.data) return;
		untrack(() => reveal(id, true));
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

	/** Delete `targets` once the person says so. `day` names the day they are all of, for its heading's Delete. */
	function remove(targets: Listed[], day?: string) {
		const one = targets.length === 1;
		const count = `${targets.length.toLocaleString()} ${one ? 'recording' : 'recordings'}`;
		confirmationDialog.open({
			title: day ? `Delete ${count} from ${day}?` : one ? 'Delete this recording?' : `Delete ${count}?`,
			description: one
				? "Its audio and transcript are deleted from this app's data folder."
				: "Their audio and transcripts are deleted from this app's data folder.",
			confirm: { text: 'Delete', variant: 'destructive' },
			// Rust refuses one being transcribed (`worker.rs`), and its answer is the toast.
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
		const target = event.target instanceof Element ? event.target : undefined;
		// Keys typed into a field, or meant for a menu or a dialog, are theirs.
		if (confirmationDialog.isOpen || target?.closest('input, textarea, [role=menu], [role=dialog], [role=alertdialog]')) return;
		if (event.key === 'Escape' && openId !== undefined) {
			event.preventDefault();
			void close();
			return;
		}
		// A button or link other than a row's keeps its own keys, and so does a covered list.
		if (covered || target?.closest('button:not([data-row]), a')) return;
		const index = found.findIndex((r) => r.id === activeId);
		const active = found[index];
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault();
			const next = index === -1 ? found[0] : found[index + (event.key === 'ArrowDown' ? 1 : -1)];
			if (next) void reveal(next.id, openId !== undefined);
		} else if (event.key === 'Enter' && active && !selecting) {
			event.preventDefault();
			openId = active.id;
		} else if (event.key === ' ' && active) {
			// Space plays, where the focused row's button would open it.
			event.preventDefault();
			if (active.audio) void play(active.id);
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
		<div class="flex min-h-14 flex-wrap items-center gap-2 px-6 py-3" inert={covered}>
			{#if selecting}
				<span class="text-sm font-medium tabular-nums">{ticked.length.toLocaleString()} selected</span>
				<Button
					disabled={!ticked.some((r) => r.text)}
					onclick={() => copy(ticked.filter((r) => r.text).map((r) => r.text).join('\n\n'), `${ticked.length} transcripts`)}
				>
					<ClipboardIcon /> Copy
				</Button>
				<Button disabled={!ticked.some((r) => r.audio)} onclick={() => transcribe(ticked.filter((r) => r.audio))}>
					<RotateCwIcon /> Transcribe again
				</Button>
				<Button disabled={ticked.length === 0} onclick={() => remove(ticked)}><Trash2Icon /> Delete</Button>
				<Button
					variant="plain"
					class="ms-auto"
					onclick={() => {
						selecting = false;
						selected.clear();
					}}
				>
					Done
				</Button>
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
				<Button onclick={() => (selecting = true)}>Select</Button>
			{/if}
		</div>

		<div class="flex min-h-0 flex-1">
			<!-- The list is its rows' container: in a narrow one the time is smaller and the words take two lines. -->
			<div class="@container min-h-0 flex-1 overflow-y-auto px-6 pb-6" bind:this={scroller} inert={covered}>
				{#each drawn as day (day.label)}
					{@const count = `${day.items.length.toLocaleString()} ${day.items.length === 1 ? 'recording' : 'recordings'}`}
					<section aria-label={day.label}>
						<div class="sticky top-0 z-10 flex h-10 items-center gap-2 border-b bg-background ps-2 text-sm">
							<h2 class="font-medium">{day.label}</h2>
							<span class="text-muted-foreground tabular-nums">{day.items.length.toLocaleString()}</span>
							<div class="ms-auto flex w-8 shrink-0 justify-center">
								<IconButton
									label="Delete {count} from {day.label}"
									class="relative size-7 text-muted-foreground/60 after:absolute after:-inset-2 after:content-[''] hover:text-destructive"
									onclick={() => remove(day.items, day.label)}
								>
									<Trash2Icon />
								</IconButton>
							</div>
						</div>
						{#each day.rows as r (r.id)}
							<ListRow
								recording={r}
								{search}
								tabbable={r.id === focusId}
								active={r.id === activeId && openId === undefined}
								opened={r.id === openId}
								{selecting}
								selected={selected.has(r.id)}
								travel={newest.has(r.id)}
								onopen={() => {
									activeId = r.id;
									openId = r.id;
								}}
								ontoggle={() => {
									activeId = r.id;
									if (selected.has(r.id)) selected.delete(r.id);
									else selected.add(r.id);
								}}
								ontranscribe={() => transcribe([r])}
							/>
						{/each}
					</section>
				{/each}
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
