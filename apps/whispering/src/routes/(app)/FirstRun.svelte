<!--
	Home before the first model is downloaded: what Whispering needs, and
	one button that gets it. It takes the recorder's place, since a recording
	made now would get no text. No setting says "first run": Home shows this
	whenever the chosen model is not on the computer, so removing the model
	brings it back.
-->
<script lang="ts">
	import { Button } from '@epicenter/ui';
	import DownloadIcon from '@lucide/svelte/icons/download';

	import microphone from '#lib/assets/studio-microphone.png';
	import { sectionHref } from '#lib/settings-sections.ts';

	let {
		name,
		description,
		sizeBytes,
		share,
		error,
		ondownload,
	}: {
		name: string;
		description: string;
		sizeBytes: number;
		/** How far the download is, from 0 to 1; undefined when none is under way. */
		share?: number;
		/** Why the last download stopped, when it did. */
		error?: string;
		ondownload: () => void;
	} = $props();

	const megabytes = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`;
</script>

<section
	class="card from-sidebar-primary/15 flex flex-col items-center gap-5 bg-linear-to-b to-transparent px-5 py-7 text-center"
	aria-label="Set up transcription"
>
	<img src={microphone} alt="" class="size-24 drop-shadow-lg" />
	<div class="flex flex-col gap-1">
		<h2 class="text-2xl font-semibold tracking-tight">
			Dictate on this device
		</h2>
		<p class="text-muted-foreground text-sm">
			Download once to transcribe offline. No account needed.
		</p>
	</div>

	{#if share !== undefined}
		<div class="flex w-full max-w-sm flex-col gap-2" role="status">
			<progress
				value={share}
				class="accent-primary h-1.5 w-full"
				aria-label="Downloading {name}"
			></progress>
			<p
				class="text-muted-foreground flex justify-between text-sm tabular-nums"
			>
				<span>{megabytes(share * sizeBytes)} of {megabytes(sizeBytes)}</span>
				<span>{Math.round(share * 100)}%</span>
			</p>
			<p class="text-muted-foreground text-xs">
				Next, record a short sentence. You can leave this screen while the model
				downloads.
			</p>
		</div>
	{:else}
		{#if error}
			<p class="text-destructive max-w-full text-sm wrap-anywhere" role="alert">
				{error}
			</p>
		{/if}
		<div class="flex flex-col items-center gap-1">
			<Button onclick={ondownload}>
				<DownloadIcon />
				{error ? 'Try again' : 'Download'} · {megabytes(sizeBytes)}
			</Button>
			<Button variant="link" href={sectionHref('dictation')}>
				Choose another model or server
			</Button>
		</div>
	{/if}
	<div class="text-muted-foreground w-full border-t pt-4 text-sm">
		<p class="text-foreground font-medium">{name}</p>
		<p>{description}</p>
	</div>
</section>
