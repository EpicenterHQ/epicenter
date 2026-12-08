<!--
	One recording as a line: its time, length, and the words around a search
	match (or its first words). A recording with no text says so. The line
	links to the recording in Recordings, so the address names the open one.

	What became of it shows with it, in the words `showResult` gives the pill
	too: what its note says, which the worker writes at each step, so the
	result is still there after a restart. Transcribing
	or cleaning up shows in place of the text; with no text, why not, as the
	line itself, the reason and the fix under it; and under a line of text,
	how it went out another way than asked. Audio with no note says only
	"No transcript". Where cleanup changed the
	text, Home's lines offer the original beside Copy; in Recordings the
	reading pane does.

	A row told to `travel` carries its recording's view-transition name, so
	on a change of page it moves to the same recording on the next one. Home names its
	three; Recordings names only those three of its rows, so a page holds
	each name once and a long list costs nothing.
-->
<script lang="ts" module>
	/** The view-transition name of the recording `id`, the same on every page. An id is letters, digits, `-` and `_`, so it needs no escaping. */
	export function travelName(id: string) {
		return `recording-${id}`;
	}
</script>

<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import { CopyButton } from '#lib/components/ui/copy-button/index.ts';
	import { Spinner } from '#lib/components/ui/spinner/index.ts';
	import { cn } from '#lib/components/ui/utils.ts';
	import { excerpt, formatDuration } from '#lib/feed.ts';
	import { type Listed, showResult } from '#lib/result.ts';
	import ToneIcon from '../ToneIcon.svelte';

	let {
		recording,
		query = '',
		selected = false,
		copy = false,
		travel = false,
		class: className,
	}: {
		recording: Listed;
		/** The search, whose words the line shows and marks. */
		query?: string;
		selected?: boolean;
		/** Offer Copy at the end of the line, and the original where cleanup changed the text. */
		copy?: boolean;
		/** Carry the recording's view-transition name: only for a recording that Home and Recordings both show. */
		travel?: boolean;
		class?: string;
	} = $props();

	const shown = $derived(recording.note && showResult(recording.note));
	/** What is worth saying about a recording that is over: one that went wrong, or another way than asked. */
	const noted = $derived(shown && shown.tone !== 'busy' && shown.tone !== 'good' ? shown : undefined);
	const time = $derived(
		recording.at === null ? recording.id : new Date(recording.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
	);
	/** A note with no length, an old one or audio transcribed later, states none. */
	const length = $derived(recording.note?.durationMs ? formatDuration(recording.note.durationMs) : '');
</script>

<div
	class={cn('flex flex-col gap-1 rounded-md px-3 py-2 text-sm hover:bg-muted', selected && 'bg-muted', className)}
	style:view-transition-name={travel ? travelName(recording.id) : undefined}
>
	<div class="flex items-center gap-3">
		<a
			href="/recordings?id={encodeURIComponent(recording.id)}"
			class="flex min-w-0 flex-1 items-baseline gap-3"
			aria-current={selected ? 'true' : undefined}
			data-sveltekit-replacestate={selected || undefined}
			data-sveltekit-reset="false"
		>
			<span class="w-16 shrink-0 tabular-nums text-muted-foreground">{time}</span>
			{#if shown?.tone === 'busy'}
				<span class="flex items-center gap-2 text-muted-foreground"><Spinner /> {shown.label}</span>
			{:else if recording.text}
				<span class="min-w-0 flex-1 truncate">
					{#each excerpt(recording.text, query) as part}
						{#if part.hit}<mark class="rounded-sm bg-yellow-500/30 text-inherit">{part.text}</mark>{:else}{part.text}{/if}
					{/each}
				</span>
			{:else if noted}
				<!-- With no text, what became of the recording is the line. -->
				<span class="flex items-center gap-2 self-center font-medium">
					<ToneIcon tone={noted.tone} class="size-4" />
					{noted.label}
				</span>
			{:else}
				<span class="flex items-center gap-2 self-center text-muted-foreground">
					<ToneIcon tone="bad" class="size-4" />
					{recording.audio ? 'No transcript' : 'No transcript and no audio'}
				</span>
			{/if}
			<span class="ml-auto shrink-0 tabular-nums text-muted-foreground">{length}</span>
		</a>
		{#if copy && recording.text && shown?.tone !== 'busy'}
			{#if recording.note?.original}
				<CopyButton text={recording.note.original} size="sm" variant="ghost">Use original</CopyButton>
			{/if}
			<CopyButton text={recording.text} size="sm" variant="ghost">Copy</CopyButton>
		{/if}
	</div>
	<!-- Outside the link, so the fix is its own press; under the text, past the time. -->
	{#if noted && (recording.text || noted.detail || noted.fix)}
		<p class="pl-19 text-xs text-muted-foreground" role={noted.tone === 'bad' ? 'alert' : 'status'}>
			<!-- Under a line of text the note says what became of it; under the label above, only why. -->
			{#if recording.text}
				<ToneIcon tone={noted.tone} class="mr-1 inline size-3.5 align-[-2px]" />
				<span class="font-medium text-foreground">{noted.label}{noted.detail ? '.' : ''}</span>
			{/if}
			{noted.detail}
			{#if noted.fix}
				<Button variant="link" size="sm" class="ml-1 h-auto p-0 text-xs" href={noted.fix.href}>{noted.fix.label}</Button>
			{/if}
		</p>
	{/if}
</div>
