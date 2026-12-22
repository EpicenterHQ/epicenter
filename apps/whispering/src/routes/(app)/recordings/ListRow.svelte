<!-- The shared table owns layout, ticks and focus. Whispering supplies the transcript
     or the reason it is missing, and one action that works without opening it. -->
<script lang="ts">
	import { IconButton, Row, Spinner } from '@epicenter/ui';
	import CopyIcon from '@lucide/svelte/icons/copy';
	import RotateCwIcon from '@lucide/svelte/icons/rotate-cw';
	import SettingsIcon from '@lucide/svelte/icons/settings';

	import { excerpt } from '#lib/feed.ts';
	import { copies } from '#lib/feedback.ts';
	import { isBusy, type Listed, showUntranscribed } from '#lib/result.ts';

	import ToneIcon from '../../ToneIcon.svelte';
	import { travelName } from '../RecordingRow.svelte';

	let {
		item,
		search,
		opened,
		selecting,
		travel,
		onopen,
		ontranscribe,
	}: {
		item: Listed;
		search: string;
		opened: boolean;
		selecting: boolean;
		travel: boolean;
		onopen: () => void;
		ontranscribe: () => void;
	} = $props();

	const busy = $derived(item.note && isBusy(item.note));
	/** What stands in for the words: while it is transcribed, or when it has none. */
	const instead = $derived(
		busy || !item.text ? showUntranscribed(item) : undefined,
	);
	const time = $derived(
		item.at === null
			? ''
			: new Date(item.at).toLocaleTimeString(undefined, {
					hour: 'numeric',
					minute: '2-digit',
				}),
	);
</script>

<Row
	value={item.id}
	data-recording=""
	tickable
	current={opened}
	onclick={onopen}
	style={travel
		? `view-transition-name: ${CSS.escape(travelName(item.id))}`
		: undefined}
>
	<span class="text-muted-foreground tabular-nums">{time}</span>
	{#snippet detail()}
		{#if instead}
			<span class="flex items-center gap-2">
				{#if busy}<Spinner />{:else}<ToneIcon
						tone={instead.tone}
						outline
						class="text-muted-foreground size-3.5"
					/>{/if}
				<span class="truncate">{instead.label}</span>
			</span>
		{:else}
			<span
				class="text-foreground @max-lg:line-clamp-2 @max-lg:whitespace-normal"
			>
				{#each excerpt(item.text, search, 160) as part}
					{#if part.hit}<mark class="rounded-sm bg-yellow-500/30 text-inherit"
							>{part.text}</mark
						>{:else}{part.text}{/if}
				{/each}
			</span>
		{/if}
	{/snippet}
	{#snippet end({ tabindex })}
		{#if !selecting && !busy}
			{#if item.text}
				<IconButton {tabindex} command={copies.text(item)}
					><CopyIcon /></IconButton
				>
			{:else if instead?.fix}
				<IconButton {tabindex} label={instead.fix.label} href={instead.fix.href}
					><SettingsIcon /></IconButton
				>
			{:else if item.audio}
				<IconButton {tabindex} label="Transcribe" onclick={ontranscribe}
					><RotateCwIcon /></IconButton
				>
			{/if}
		{/if}
	{/snippet}
</Row>
