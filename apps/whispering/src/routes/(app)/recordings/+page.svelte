<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import {
		Button,
		type Command,
		confirm,
		createRovingFocus,
		DropdownMenu,
		type IdentifiedCommand,
		Input,
		List,
		ListLabel,
		runCommand,
		Spinner,
		State,
	} from '@epicenter/ui';
	import { createQuery } from '@tanstack/svelte-query';
	import { onDestroy, tick, untrack } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { messageOf } from 'wellcrafted/error';
	import { mutation, query, runMutation } from 'wellcrafted/query';

	import type { Listed_Serialize as Listed } from '#lib/bindings.gen.ts';
	import {
		groupByDay,
		matches,
		recentRecordings,
		searchWords,
	} from '#lib/feed.ts';
	import {
		copies,
		openFolder,
		revealRecording,
		toastOnError,
	} from '#lib/feedback.ts';
	import { app, queryClient } from '#lib/queries.ts';
	import { recordings } from '#lib/recordings.ts';
	import { hasTranscript, isBusy } from '#lib/result.ts';

	import CommandPalette from '../CommandPalette.svelte';
	import PageHeader from '../PageHeader.svelte';
	import HistoryDetail from './HistoryDetail.svelte';
	import ListRow from './ListRow.svelte';
	import MoreActions from './MoreActions.svelte';

	/** Rows drawn at first, and added each time the end of the list comes near. */
	const STEP = 100;
	/** The page's width, in pixels, from which an opened recording sits beside the list rather than over it. */
	const PANEL_FROM = 768;

	const list = createQuery(() => query(app.recordings.list));
	const historyError = $derived(list.error ?? list.data?.error);
	const rows = $derived(historyError ? [] : (list.data?.rows ?? []));
	const newestFirst = $derived(rows.toReversed());
	let search = $state('');
	const words = $derived(searchWords(search));
	const searching = $derived(words.length > 0);
	const focus = createRovingFocus();
	// No set outside Select mode. An empty set means Select is on with no targets.
	let selected = $state.raw<ReadonlySet<string>>();
	const selecting = $derived(selected !== undefined);
	/** The item open in the reader. */
	let openId = $state<string>();
	/** How many rows are drawn. */
	let limit = $state(STEP);
	let width = $state(0);
	let scroller = $state<HTMLElement>();
	let historyPane = $state<HTMLDivElement>();
	let activeElement = $state<Element | null>();
	// Other panes own their keys. WebKit can leave focus on the body after a click.
	const inHistory = $derived(
		!activeElement ||
			activeElement === document.body ||
			historyPane?.contains(activeElement),
	);

	const found = $derived(
		searching ? newestFirst.filter((r) => matches(r.text, words)) : newestFirst,
	);
	const days = $derived(groupByDay(found));
	/** The days as drawn: every one whole until `limit` rows, the last cut there. */
	const drawn = $derived.by(() => {
		let left = limit;
		const out = [];
		for (const day of days) {
			if (left <= 0) break;
			out.push({ day, visible: day.items.slice(0, left) });
			left -= day.items.length;
		}
		return out;
	});
	const ticked = $derived(
		selected?.size ? found.filter((r) => selected?.has(r.id)) : [],
	);
	const batch = $derived.by(() => {
		const items = ticked;
		const audio = items.filter((r) => r.audio && !isBusy(r.note));
		const label = (n: number) => `${n} selected recording${n === 1 ? '' : 's'}`;
		const again = audio.some(hasTranscript) ? ' again' : '';
		return {
			copy: copies.selected(items),
			transcribeLabel: `Transcribe${again}`,
			transcribe: {
				id: `transcribe-checked:${audio.map((r) => r.id).join(',')}`,
				label: `Transcribe ${label(audio.length)}${again}`,
				disabled: !audio.length,
				run: () => transcribe(audio),
			},
			remove: {
				id: `delete-checked:${items.map((r) => r.id).join(',')}`,
				label: `Delete ${label(items.length)}`,
				disabled: !items.length,
				run: () => remove(items),
			},
		};
	});
	/** The recordings Home shows, whose rows move there and back on a change of page. */
	const newest = $derived(recentRecordings(rows));
	/** Looked up in the whole list, so a narrower search leaves it open. */
	const opened = $derived(
		openId === undefined ? undefined : rows.find((r) => r.id === openId),
	);
	const focused = $derived(found.find((r) => r.id === focus.current));
	// A disappearing reader must never retarget Copy to the next row.
	const target = $derived(openId === undefined ? focused : opened);
	const copy = $derived(selecting ? batch.copy : target && copies.text(target));
	let reader = $state<HistoryDetail>();
	// Palette search takes focus. Keep the selected words with their source.
	let passage = $state.raw<{ source: Listed; text: string }>();
	const local = $derived.by(() => {
		const items: IdentifiedCommand[] = [];
		if (selecting) {
			if (covered || !ticked.length) return items;
			items.push(batch.copy);
			if (recordings.canTranscribe && !batch.transcribe.disabled)
				items.push(batch.transcribe);
			items.push(batch.remove);
			return items;
		}
		const item = target;
		if (!item) return items;
		const words = opened && passage?.source === item ? passage.text : '';
		const when =
			item.at === null
				? item.text.slice(0, 32)
				: new Date(item.at).toLocaleString(undefined, {
						dateStyle: 'short',
						timeStyle: 'short',
					});
		const current = copies.text(item, words);
		if (!current.disabled)
			items.push({ ...current, label: current.label + ' · ' + when });
		const original = copies.original(item);
		if (original)
			items.push({ ...original, label: original.label + ' · ' + when });
		if (!opened) return items;
		if (isBusy(item.note)) return items;
		if (item.audio) {
			const playing = playingId === item.id && !paused;
			items.push({
				id: `${playing ? 'pause' : 'play'}:${item.id}`,
				label: playing ? 'Pause open recording' : 'Play open recording',
				run: () => play(item.id),
			});
			if (recordings.canTranscribe)
				items.push({
					id: `transcribe:${item.id}`,
					label: hasTranscript(item)
						? 'Transcribe open recording again'
						: 'Transcribe open recording',
					run: () => transcribe([item]),
				});
		}
		items.push(revealRecording(item), {
			id: `delete:${item.id}`,
			label: 'Delete open recording',
			run: () => remove([item]),
		});
		return items;
	});
	const wide = $derived(width >= PANEL_FROM);
	/** Whether the open recording covers the page, which then takes no keys or clicks. */
	const covered = $derived(opened !== undefined && !wide);

	function press(item: Listed) {
		const id = item.id;
		if (!selected) {
			// A pointer press in WebKit need not focus the row.
			if (wide) focus.focus(id);
			openId = id;
			return;
		}
		// A checkbox is beside the row button, so it doesn't move the list cursor.
		if (focus.current !== id) focus.focus(id);
		const next = new Set(selected);
		if (!next.delete(id)) next.add(id);
		selected = next;
	}

	/** Draw the item `id`, put the keys on it and open it. */
	async function reveal(id: string) {
		selected = undefined;
		let index = found.findIndex((r) => r.id === id);
		if (index === -1 && rows.some((r) => r.id === id)) {
			search = '';
			index = found.findIndex((r) => r.id === id);
		}
		if (index === -1) return;
		if (index >= limit) limit = Math.ceil((index + 1) / STEP) * STEP;
		openId = id;
		await tick();
		if (!covered) focus.focus(id);
	}

	/** Close the open recording, and give the keys back to its row. */
	async function close() {
		const id = openId;
		if (!recordings.desktop && playingId === id) stop();
		openId = undefined;
		await tick();
		if (id && !focus.focus(id) && focus.current) focus.focus(focus.current);
	}

	// `?id=` from the pill or Home opens that recording once the list is here, then leaves the address.
	$effect(() => {
		const id = page.url.searchParams.get('id');
		if (!id || !list.data || historyError || list.isFetching) return;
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

	// Space on a row and Play in the reader share one player. Keep a paused
	// source for resume, release it when it ends or another take replaces it.
	let active = $state.raw<{
		id: string;
		audio: HTMLAudioElement;
		release?: () => void;
	}>();
	const playingId = $derived(active?.id);
	let paused = $state(true);
	let progress = $state(0);

	function stop() {
		if (!active) return;
		const { audio, release } = active;
		active = undefined;
		paused = true;
		progress = 0;
		audio.onpause = null;
		audio.onended = null;
		audio.onerror = null;
		audio.pause();
		audio.removeAttribute('src');
		audio.load();
		release?.();
	}
	onDestroy(stop);

	function playbackFailed(description?: string) {
		stop();
		toast.error('Could not play the recording', { description });
	}

	$effect(() => {
		if (!active) return;
		const { audio, id } = active;
		if (!recordings.desktop && (selecting || (opened && opened.id !== id)))
			return stop();
		const row = rows.find((r) => r.id === id);
		if (!row?.audio) return stop();
		if (paused) return;
		let frame = 0;
		const step = () => {
			const total =
				Number.isFinite(audio.duration) && audio.duration > 0
					? audio.duration
					: (row.note?.durationMs ?? 0) / 1000;
			if (total > 0) progress = Math.min(1, audio.currentTime / total);
			frame = requestAnimationFrame(step);
		};
		frame = requestAnimationFrame(step);
		return () => cancelAnimationFrame(frame);
	});

	async function play(id: string) {
		if (active?.id !== id) {
			stop();
			active = { id, audio: new Audio() };
		} else if (!paused) {
			if (!active.release) return stop();
			paused = true;
			return active.audio.pause();
		}
		const take = active;
		const { audio } = take;
		paused = false;
		try {
			if (!take.release) {
				const source = await recordings.playback(id);
				// A second press or navigation can win the race with a file read.
				if (active !== take) return source.release();
				take.release = source.release;
				audio.onended = stop;
				audio.onpause = () => (paused = audio.paused);
				audio.onerror = () => playbackFailed(audio.error?.message);
				audio.src = source.url;
			}
			await audio.play();
		} catch (error) {
			if (active !== take || paused) return;
			playbackFailed(messageOf(error));
		}
	}

	/** On the web the mutation asks before sending audio and before replacing text. */
	async function transcribe(targets: Listed[]) {
		if (recordings.desktop && targets.some(hasTranscript)) {
			const yes = await confirm({
				title:
					targets.length === 1
						? 'Transcribe this recording again?'
						: `Transcribe ${targets.length} recordings again?`,
				description:
					'A new transcript replaces the existing text, including any edits and the original before cleanup.',
				confirm: 'Transcribe again',
			});
			if (!yes) return;
		}
		if (selected) selected = new Set();
		const title = 'Could not transcribe the recording';
		if (recordings.desktop) {
			const { data, error } = await runMutation(
				queryClient,
				mutation(app.recordings.transcribe),
				targets.map((row) => row.id),
			);
			for (const failure of error === null ? data : [error])
				toastOnError(failure, title);
			return;
		}
		// Each upload is a separate decision. Refresh its result before asking again.
		const upload = mutation(app.recordings.upload, {
			send: (url) =>
				confirm({
					title: 'Send this recording for transcription?',
					description:
						'Audio and saved dictionary hints will go to ' + url + '.',
					confirm: 'Send',
				}),
			replace: (text) =>
				confirm({
					title: 'Replace the saved transcript?',
					description: text,
					confirm: 'Replace transcript',
				}),
		});
		for (const { id } of targets) {
			const { error } = await runMutation(queryClient, upload, id);
			toastOnError(error, title);
		}
	}

	/** Delete `targets` once the person says so. `day` names the day they are all of, for its heading's Delete. */
	async function remove(targets: Listed[], day?: string) {
		const one = targets.length === 1;
		const count = `${targets.length.toLocaleString()} ${one ? 'recording' : 'recordings'}`;
		const yes = await confirm({
			title: day
				? `Delete ${count} from ${day}?`
				: one
					? 'Delete this recording?'
					: `Delete ${count}?`,
			description:
				'This deletes the audio and transcripts. This cannot be undone.',
			confirm: 'Delete',
		});
		if (!yes) return;
		selected = undefined;
		const { data: failures, error } = await runMutation(
			queryClient,
			mutation(app.recordings.delete),
			targets.map((row) => row.id),
		);
		for (const failure of error === null ? failures : [error])
			toastOnError(failure, 'Could not delete the recording');
	}

	const done = {
		label: 'Done',
		shortcut: 'Esc',
		run: () => (selected = undefined),
	};
	const playback = $derived.by(() => {
		const row = focused;
		if (covered || selecting || !row?.audio) return;
		return {
			label: 'Play or pause recording',
			shortcut: 'Space',
			run: () => play(row.id),
		};
	});
	const shortcuts = $derived.by(() => {
		const keys: Command[] = [];
		if (!inHistory) return keys;
		if (opened)
			keys.push({ label: 'Close recording', shortcut: 'Esc', run: close });
		else if (selecting) keys.push(done);
		const row = focused;
		if (covered || !row) return keys;
		keys.push(
			{ label: 'Next recording', shortcut: 'j', run: focus.next },
			{ label: 'Previous recording', shortcut: 'k', run: focus.previous },
			{
				label: selecting ? 'Toggle selection' : 'Open recording',
				shortcut: 'Enter',
				run: () => press(row),
			},
		);
		if (selecting)
			keys.push({
				label: 'Toggle selection',
				shortcut: 'x',
				run: () => press(row),
			});
		if (playback) keys.push(playback);
		return keys;
	});

	function onRow(event: Event) {
		return (
			event.target instanceof HTMLElement &&
			event.target.hasAttribute('data-roving-item')
		);
	}

	// A global mod+c binding would swallow native Copy in editors and selections.
	function copyShortcut(event: KeyboardEvent) {
		if (
			!inHistory ||
			event.defaultPrevented ||
			event.isComposing ||
			event.repeat ||
			event.key !== 'c' ||
			!(event.metaKey || event.ctrlKey) ||
			event.altKey ||
			window.getSelection()?.toString() ||
			!copy ||
			copy.disabled ||
			(event.target instanceof Element &&
				event.target.closest(
					'input, textarea, [contenteditable], dialog, [role=menu], [role=dialog], [role=alertdialog], a, nav',
				))
		)
			return;
		event.preventDefault();
		runCommand(copy);
	}
</script>

<svelte:head><title>History · Whispering</title></svelte:head>
<svelte:document bind:activeElement />
<svelte:window onkeydown={copyShortcut} />
<CommandPalette
	{local}
	{shortcuts}
	onopening={() => {
		passage = opened && { source: opened, text: reader?.readSelection() ?? '' };
	}}
/>

<!-- The page's width places an opened recording: beside the list, or over the whole page. -->
<div
	class="@container/page relative flex min-h-0 flex-1 flex-col"
	bind:this={historyPane}
	bind:clientWidth={width}
>
	<div class="border-b px-6 pt-8 pb-5" inert={covered}>
		<PageHeader
			title="History"
			description={recordings.desktop
				? 'Search transcripts, play recordings or copy a passage.'
				: 'Saved only in this browser. Download audio you want to keep before clearing site data.'}
		/>
	</div>

	{#if historyError}
		<div class="px-6 py-3 text-sm" role="alert">
			{messageOf(historyError)}
			<Button
				variant="link"
				command={{
					label: 'Try again',
					pending: list.isFetching,
					run: () => list.refetch(),
				}}
			/>
		</div>
	{:else if list.isPending}
		<div class="flex flex-1 items-center justify-center"><Spinner /></div>
	{:else}
		<!-- While selecting, what to do with the ticked rows; otherwise search. -->
		<div
			class="flex min-h-14 flex-wrap items-center gap-(--control-gap) px-6 py-3"
			inert={covered}
		>
			{#if selecting}
				<span class="text-sm font-medium tabular-nums"
					>{ticked.length.toLocaleString()} selected</span
				>
				<Button variant="outline" command={batch.copy} />
				{#if recordings.canTranscribe}
					<Button
						variant="outline"
						command={{ ...batch.transcribe, label: batch.transcribeLabel }}
					/>
				{/if}
				<Button
					variant="outline"
					command={{ ...batch.remove, label: 'Delete' }}
				/>
				<Button variant="ghost" class="ms-auto" command={done} />
			{:else}
				{@const searchLabel = recordings.desktop
					? 'Search history'
					: 'Search transcripts'}
				<Input
					type="search"
					placeholder={searchLabel}
					aria-label={searchLabel}
					class="min-w-0 flex-1 @2xl/page:max-w-72"
					bind:value={search}
					oninput={() => {
						limit = STEP;
						scroller?.scrollTo({ top: 0 });
					}}
				/>
				{#if recordings.desktop}
					<Button
						variant="outline"
						aria-label="Open Whispering folder"
						class="ms-auto"
						command={{
							label: 'Open folder',
							run: () => openFolder('current'),
						}}
					/>
				{/if}
				{#if found.length}
					<Button
						variant="outline"
						aria-label="Select recordings"
						command={{
							label: 'Select',
							run: () => {
								openId = undefined;
								selected = new Set();
							},
						}}
					/>
				{/if}
			{/if}
		</div>

		<div class="flex min-h-0 flex-1">
			<div
				class="min-h-0 min-w-0 flex-1 scroll-pt-10 overflow-y-auto px-6 pb-6 [--list-title:4.5rem]"
				bind:this={scroller}
				inert={covered}
			>
				<List
					{focus}
					label="Recordings"
					variant="table"
					narrow="wrap"
					onfocusin={(event) => {
						// Follow real row focus, not the fallback tab stop after filtering.
						if (opened && !covered && onRow(event)) openId = focus.current;
					}}
					onkeydown={(event) => {
						// Space on the row plays it. Checkboxes and action buttons keep Space.
						if (
							event.key !== ' ' ||
							event.defaultPrevented ||
							event.isComposing ||
							event.altKey ||
							event.metaKey ||
							event.ctrlKey ||
							event.shiftKey ||
							!playback ||
							!onRow(event)
						)
							return;
						event.preventDefault();
						if (!event.repeat) runCommand(playback);
					}}
				>
					{#each drawn as { day, visible } (day.label)}
						{@const count = day.items.length}
						<ListLabel {count}>
							{day.label}
							{#snippet action()}
								<MoreActions label={`Actions for ${day.label}`}>
									<DropdownMenu.Item
										variant="destructive"
										command={{
											label: `Delete ${count.toLocaleString()} ${count === 1 ? 'recording' : 'recordings'} from ${day.label}…`,
											run: () => remove(day.items, day.label),
										}}
									/>
								</MoreActions>
							{/snippet}
						</ListLabel>
						{#each visible as r (r.id)}
							<ListRow
								item={r}
								{words}
								opened={r.id === openId}
								checked={selected?.has(r.id)}
								travel={newest.includes(r)}
								onpress={() => press(r)}
								ontranscribe={() => transcribe([r])}
							/>
						{/each}
					{/each}
				</List>
				{#if found.length > limit}
					{#key limit}<div class="h-px" {@attach more}></div>{/key}
				{/if}
				{#if !searching && !rows.length}
					<State kind="empty" pane title="No recordings yet">
						Record from <a
							class="hover:text-foreground underline underline-offset-4"
							href="/">Home</a
						>{#if recordings.desktop}, or press ⌘⇧; in any app.{:else}.{/if}
					</State>
				{:else if searching && !found.length}
					<p class="text-muted-foreground py-8 text-center text-sm">
						No matching recordings.
					</p>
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
						onplay={() => play(opened.id)}
						ontranscribe={(r) => transcribe([r])}
						ondelete={(r) => remove([r])}
						onclose={close}
						class={wide
							? 'w-80 shrink-0 border-s @4xl/page:w-96'
							: 'absolute inset-0 z-20'}
					/>
				{/key}
			{/if}
		</div>
	{/if}
</div>
