<!--
	One recording in the reading pane: what became of its take when that
	needs saying, its transcript to edit, what the server wrote when cleanup
	changed it, its audio, and the files it lives in. The pill opens a take
	here, so this is where its reason is read in full, with the fix.

	An edit is a draft here until its save lands: a refetch of the list never
	overwrites it, an edit made while the save was in flight stays, and a save
	that fails says so beside the text, which stays, with Retry.
-->
<script lang="ts">
	import * as Alert from '@epicenter/ui/alert';
	import { Button } from '@epicenter/ui/button';
	import { confirmationDialog } from '@epicenter/ui/confirmation-dialog';
	import { CopyButton } from '@epicenter/ui/copy-button';
	import { IconButton } from '@epicenter/ui/icon-button';
	import { Spinner } from '@epicenter/ui/spinner';
	import { Textarea } from '@epicenter/ui/textarea';
	import { toastOnError } from '@epicenter/ui/toast-on-error';
	import ArrowLeftIcon from '@lucide/svelte/icons/arrow-left';
	import Trash2Icon from '@lucide/svelte/icons/trash-2';
	import { runMutation } from 'wellcrafted/query';
	import { goto } from '$app/navigation';
	import { recordings, type SavedRecording } from '#lib/data/recordings.ts';
	import { getDictation } from '#lib/dictation-view.ts';
	import { formatDuration } from '#lib/feed.ts';
	import { queryClient, recordingsMutations } from '#lib/queries.ts';
	import { resultOf, showResult } from '#lib/take-result.ts';
	import ToneIcon from '../../ToneIcon.svelte';
	import ResultAlert from '../ResultAlert.svelte';

	let { recording }: { recording: SavedRecording } = $props();

	const dictation = getDictation();

	let draft = $state<string>();
	let saveError = $state<string>();
	/**
	 * The URL the player streams from. It hangs on the audio's path alone, a
	 * string, not on the whole recording, so a refetch of the list does not
	 * reload the player mid-play.
	 */
	const audio = $derived(recording.audio);
	const audioUrl = $derived(audio && recordings.audioUrl(recording.id, audio));

	const transcript = $derived(draft ?? recording.text);
	const shown = $derived.by(() => {
		const result = resultOf(dictation.result(recording.id), recording.note);
		return result && showResult(result);
	});
	const transcribing = $derived(shown?.tone === 'busy');
	const when = $derived(
		recording.at?.toLocaleString(undefined, {
			weekday: 'short',
			month: 'short',
			day: 'numeric',
			hour: 'numeric',
			minute: '2-digit',
		}) ?? recording.id,
	);

	async function save() {
		const submitted = draft;
		if (submitted === undefined) return;
		const saved = await runMutation(queryClient, recordingsMutations.edit, {
			id: recording.id,
			text: submitted,
		});
		if (saved.error) {
			saveError = saved.error.message;
			return;
		}
		saveError = undefined;
		// The text is the person's now, and the note says so; what dictation holds no longer describes it.
		dictation.forget(recording.id);
		if (draft === submitted) draft = undefined;
	}

	function transcribe() {
		if (!recording.text) return dictation.transcribe(recording.id);
		confirmationDialog.open({
			title: 'Transcribe this recording again?',
			description: 'The new transcript replaces the text here, including any edits.',
			confirm: { text: 'Transcribe again' },
			onConfirm: () => {
				draft = undefined;
				dictation.transcribe(recording.id);
			},
		});
	}

	function confirmDelete() {
		confirmationDialog.open({
			title: 'Delete this recording?',
			description: "Its audio and transcript are deleted from this app's data folder.",
			confirm: { text: 'Delete', variant: 'destructive' },
			onConfirm: async () => {
				dictation.forget(recording.id);
				const deleted = await runMutation(queryClient, recordingsMutations.delete, { id: recording.id });
				if (deleted.error) return toastOnError(deleted, 'Could not delete the recording');
				await goto('/recordings', { replace: true, reset: false });
			},
		});
	}
</script>

<article class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4" aria-label="Recording">
	<header class="flex items-center gap-2">
		<IconButton label="Back to the list" variant="ghost" size="sm" href="/recordings" class="md:hidden">
			<ArrowLeftIcon />
		</IconButton>
		<h2 class="flex-1 text-sm text-muted-foreground tabular-nums">
			{when}{recording.note?.durationMs ? ` · ${formatDuration(recording.note.durationMs)}` : ''}
		</h2>
		{#if transcribing}
			<Spinner class="text-muted-foreground" />
		{:else if recording.audio}
			<Button size="sm" variant="ghost" onclick={transcribe}>
				{recording.text ? 'Transcribe again' : 'Transcribe'}
			</Button>
		{/if}
		<CopyButton text={transcript} size="sm" variant="outline" disabled={!transcript}>Copy</CopyButton>
		<IconButton label="Delete" size="sm" variant="ghost" onclick={confirmDelete}>
			<Trash2Icon />
		</IconButton>
	</header>

	{#if shown && shown.tone !== 'good'}<ResultAlert {shown} />{/if}

	<Textarea
		aria-label="Transcript"
		placeholder={transcribing ? 'Transcribing...' : 'No transcript yet. Type one here.'}
		class="min-h-40 text-base"
		disabled={transcribing}
		bind:value={() => transcript, (text) => (draft = text)}
		onblur={save}
	/>
	{#if saveError}
		<Alert.Root variant="destructive">
			<ToneIcon tone="bad" />
			<Alert.Description class="col-start-2">Your edit is not saved yet: {saveError}</Alert.Description>
			<Alert.Action><Button size="sm" variant="outline" onclick={save}>Retry</Button></Alert.Action>
		</Alert.Root>
	{/if}

	{#if recording.note?.original && !transcribing}
		<details class="text-sm">
			<summary class="cursor-pointer text-muted-foreground">Original, before cleanup</summary>
			<div class="mt-2 flex items-start gap-2">
				<p class="flex-1 whitespace-pre-wrap text-muted-foreground">{recording.note.original}</p>
				<CopyButton text={recording.note.original} size="sm" variant="ghost">Use original</CopyButton>
			</div>
		</details>
	{/if}

	{#if audioUrl}
		<!-- `preload="none"`: nothing is read until the person presses play. -->
		{#await audioUrl then { data: src }}
			{#if src}<audio controls preload="none" {src} class="h-9 w-full"></audio>{/if}
		{/await}
	{/if}

	<dl class="mt-auto grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-t pt-3 text-xs text-muted-foreground">
		<dt>Transcript</dt>
		<dd class="truncate font-mono">{recordings.notePath(recording.id)}</dd>
		<dt>Audio</dt>
		<dd class="truncate font-mono">{recording.audio ?? 'none'}</dd>
		<dt>Kept in</dt>
		<dd>this app's data folder</dd>
	</dl>
</article>
