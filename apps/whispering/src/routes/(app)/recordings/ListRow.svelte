<!-- The shared table owns layout, ticks and focus. Whispering supplies the transcript
     or the reason it is missing, and one action that works without opening it. -->
<script lang="ts">
	import { IconButton, Row, Spinner } from '@epicenter/ui';
	import CopyIcon from '@lucide/svelte/icons/copy';
	import { copyText } from '#lib/feedback.ts';
	import RotateCwIcon from '@lucide/svelte/icons/rotate-cw';
	import SettingsIcon from '@lucide/svelte/icons/settings';
	import { excerpt } from '#lib/feed.ts';
	import { type Listed, showResult, showUntranscribed } from '#lib/result.ts';
	import ToneIcon from '../../ToneIcon.svelte';
	import { travelName } from '../RecordingRow.svelte';

	let {
		recording, search, opened, selecting, travel, onopen, ontranscribe,
	}: {
		recording: Listed;
		search: string;
		opened: boolean;
		selecting: boolean;
		travel: boolean;
		onopen: (shift: boolean) => void;
		ontranscribe: () => void;
	} = $props();

	const busy = $derived(recording.note ? showResult(recording.note).tone === 'busy' : false);
	/** What stands in for the words: while it is transcribed, or when it has none. */
	const instead = $derived(busy || !recording.text ? showUntranscribed(recording) : undefined);
	const time = $derived(
		recording.at === null ? '' : new Date(recording.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
	);
</script>

<Row
	value={recording.id}
	data-recording=""
	current={opened}
	onclick={(event) => onopen(event.shiftKey)}
	style={travel ? `view-transition-name: ${CSS.escape(travelName(recording.id))}` : undefined}
>
	<span class="text-muted-foreground tabular-nums">{time}</span>
	{#snippet detail()}
		{#if instead}
			<span class="flex items-center gap-2">
				{#if busy}<Spinner />{:else}<ToneIcon tone={instead.tone} outline class="size-3.5 text-muted-foreground" />{/if}
				<span class="truncate">{instead.label}</span>
			</span>
		{:else}
			<span class="text-foreground @max-lg:line-clamp-2 @max-lg:whitespace-normal">
				{#each excerpt(recording.text, search, 160) as part}
					{#if part.hit}<mark class="rounded-sm bg-yellow-500/30 text-inherit">{part.text}</mark>{:else}{part.text}{/if}
				{/each}
			</span>
		{/if}
	{/snippet}
	{#snippet end({ tabindex })}
		{#if !selecting && !busy}
			{#if recording.text}
				<IconButton size="sm" {tabindex} label="Copy" onclick={() => copyText(recording.text)}><CopyIcon /></IconButton>
			{:else if instead?.fix}
				<IconButton size="sm" {tabindex} label={instead.fix.label} href={instead.fix.href}><SettingsIcon /></IconButton>
			{:else if recording.audio}
				<IconButton size="sm" {tabindex} label="Transcribe" onclick={ontranscribe}><RotateCwIcon /></IconButton>
			{/if}
		{/if}
	{/snippet}
</Row>
