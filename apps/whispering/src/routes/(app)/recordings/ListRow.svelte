<!-- History owns selection; the shared table owns layout and focus. -->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { Checkbox, IconButton, Row, Spinner } from '@epicenter/ui';
	import AudioLinesIcon from '@lucide/svelte/icons/audio-lines';
	import CopyIcon from '@lucide/svelte/icons/copy';
	import FileTextIcon from '@lucide/svelte/icons/file-text';
	import RotateCwIcon from '@lucide/svelte/icons/rotate-cw';
	import SettingsIcon from '@lucide/svelte/icons/settings';

	import { excerpt, formatDuration } from '#lib/feed.ts';
	import { copies } from '#lib/feedback.ts';
	import { recordings } from '#lib/recordings.ts';
	import type { Listed_Serialize as Listed } from '#lib/bindings.gen.ts';
	import { isBusy, showUntranscribed } from '#lib/result.ts';

	import ToneIcon from '../../ToneIcon.svelte';
	import { travelName } from '../RecordingRow.svelte';

	let {
		item,
		search,
		opened,
		checked,
		travel,
		onpress,
		ontranscribe,
	}: {
		item: Listed;
		search: string;
		opened: boolean;
		checked?: boolean;
		travel: boolean;
		onpress: () => void;
		ontranscribe: () => void;
	} = $props();

	const busy = $derived(item.note && isBusy(item.note));
	/** What stands in for the words: while it is transcribed, or when it has none. */
	const instead = $derived(
		busy || !item.text ? showUntranscribed(item) : undefined,
	);
	const time = $derived(
		item.at === null
			? 'Unknown'
			: new Date(item.at).toLocaleTimeString(undefined, {
					hour: 'numeric',
					minute: '2-digit',
				}),
	);
</script>

{#snippet checkbox({ tabindex }: { tabindex: number | undefined })}
	<Checkbox
		{tabindex}
		aria-label={`Select recording at ${time}`}
		{checked}
		onCheckedChange={onpress}
	/>
{/snippet}

<Row
	command={{ id: item.id, label: time, run: onpress }}
	start={checked === undefined ? undefined : checkbox}
	current={opened}
>
	{#snippet detail()}
		{@const name = travel ? travelName(item.id) : undefined}
		{#if instead && !recordings.desktop && item.audio && !busy}
			<span class="flex items-center gap-2" style:view-transition-name={name}>
				<AudioLinesIcon class="size-3.5 shrink-0" />
				<span class="truncate">
					Audio only{item.note?.durationMs
						? ` · ${formatDuration(item.note.durationMs)}`
						: ''}
				</span>
			</span>
		{:else if instead}
			<span class="flex items-center gap-2" style:view-transition-name={name}>
				{#if busy}<Spinner />{:else}<ToneIcon
						tone={instead.tone}
						outline
						class="text-muted-foreground size-3.5"
					/>{/if}
				<span class="truncate">{instead.label}</span>
			</span>
		{:else}
			<span
				class="text-foreground block truncate @max-lg:line-clamp-2 @max-lg:whitespace-normal"
				style:view-transition-name={name}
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
		{#if checked === undefined && !busy}
			{#if item.text}
				<IconButton {tabindex} command={copies.text(item)}
					><CopyIcon /></IconButton
				>
			{:else if instead?.fix}
				{@const fix = instead.fix}
				<IconButton
					{tabindex}
					command={{ label: fix.label, run: () => goto(fix.href) }}
				>
					<SettingsIcon />
				</IconButton>
			{:else if item.audio && recordings.canTranscribe}
				<IconButton
					{tabindex}
					command={{ label: 'Transcribe', run: ontranscribe }}
				>
					{#if recordings.desktop}<RotateCwIcon />{:else}<FileTextIcon />{/if}
				</IconButton>
			{/if}
		{/if}
	{/snippet}
</Row>
