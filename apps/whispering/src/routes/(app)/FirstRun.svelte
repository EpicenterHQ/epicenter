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

<section class="card flex flex-col gap-5 p-6" aria-label="Set up transcription">
	<div class="flex items-start gap-4">
		<div
			class="bg-primary/10 text-primary flex size-12 shrink-0 items-center justify-center rounded-xl"
		>
			<DownloadIcon class="size-6" />
		</div>
		<div class="flex min-w-0 flex-col gap-1">
			<h2 class="text-lg font-semibold">{name}</h2>
			<p class="text-sm font-medium">{description}</p>
			<p class="text-muted-foreground text-sm">
				Download once to dictate offline. Whispering transcribes your speech on
				this computer.
			</p>
		</div>
	</div>

	{#if share !== undefined}
		<div class="flex flex-col gap-2" role="status">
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
				You can leave this screen. The download carries on.
			</p>
		</div>
	{:else}
		{#if error}
			<p class="text-destructive text-sm" role="alert">{error}</p>
		{/if}
		<div class="flex flex-wrap items-center gap-x-4 gap-y-2">
			<Button onclick={ondownload}>
				<DownloadIcon />
				{error ? 'Try again' : 'Download'} · {megabytes(sizeBytes)}
			</Button>
			<Button variant="link" href={sectionHref('transcription')}>
				Choose another model or server
			</Button>
		</div>
	{/if}
</section>
