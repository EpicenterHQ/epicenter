<!-- The shared table owns layout, ticks and focus. Whispering supplies the transcript
     or the reason it is missing, and one action that works without opening it. -->
<script lang="ts">
	import { IconButton, Row, Spinner } from '@epicenter/ui';
	import ClockIcon from '@lucide/svelte/icons/clock';
	import CheckIcon from '@lucide/svelte/icons/check';
	import CopyIcon from '@lucide/svelte/icons/copy';
	import { copies } from '#lib/feedback.ts';
	import RotateCwIcon from '@lucide/svelte/icons/rotate-cw';
	import SettingsIcon from '@lucide/svelte/icons/settings';
	import { excerpt, type HistoryItem } from '#lib/feed.ts';
	import { showResult, showUntranscribed } from '#lib/result.ts';
	import ToneIcon from '../../ToneIcon.svelte';
	import { travelName } from '../RecordingRow.svelte';

	let {
		item, search, opened, selecting, travel, onopen, ontranscribe,
	}: {
		item: HistoryItem;
		search: string;
		opened: boolean;
		selecting: boolean;
		travel: boolean;
		onopen: () => void;
		ontranscribe?: (() => void) | undefined;
	} = $props();

	const recording = $derived('kept' in item ? undefined : item);
	const busy = $derived(recording?.note ? showResult(recording.note).tone === 'busy' : false);
	/** What stands in for the words: while it is transcribed, or when it has none. */
	const instead = $derived(recording && (busy || !item.text) ? showUntranscribed(recording) : undefined);
	const time = $derived(
		item.at === null ? '' : new Date(item.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
	);
</script>

<Row
	value={item.id}
	data-recording=""
	tickable={!!recording}
	current={opened}
	onclick={onopen}
	style={travel ? `view-transition-name: ${CSS.escape(travelName(item.id))}` : undefined}
>
	<span class="text-muted-foreground tabular-nums">{time}</span>
	{#snippet detail()}
		{#if instead}
			<span class="flex items-center gap-2">
				{#if busy}<Spinner />{:else}<ToneIcon tone={instead.tone} outline class="size-3.5" />{/if}
				<span class="truncate">{instead.label}</span>
			</span>
		{:else}
			<span class="text-foreground">
				{#each excerpt(item.text || 'Empty saved text', search, 160) as part}
					{#if part.hit}<mark class="rounded-sm bg-yellow-500/30 text-inherit">{part.text}</mark>{:else}{part.text}{/if}
				{/each}
			</span>
		{/if}
	{/snippet}
	{#snippet end({ tabindex })}
		{#if 'kept' in item && item.kept.delivery}
			{@const state = item.kept.delivery}
			{#if state.kind === 'sent'}
				<span class="text-muted-foreground" role="img" aria-label={state.version === item.kept.version ? 'Sent to Epicenter' : 'Earlier version sent'}><CheckIcon class="size-4" /></span>
			{:else}
				<span class="text-muted-foreground" role="img" aria-label={state.kind === 'unavailable' ? 'Status unavailable' : state.attempted ? 'Delivery unconfirmed' : 'Queued'}><ClockIcon class="size-4" /></span>
			{/if}
		{/if}
		{#if !selecting && !busy}
			{#if item.text}
				<IconButton {tabindex} command={copies.text(item)}><CopyIcon /></IconButton>
			{:else if instead?.fix}
				<IconButton {tabindex} label={instead.fix.label} href={instead.fix.href}><SettingsIcon /></IconButton>
			{:else if recording?.audio}
				<IconButton {tabindex} label="Transcribe" onclick={ontranscribe}><RotateCwIcon /></IconButton>
			{/if}
		{/if}
	{/snippet}
</Row>
