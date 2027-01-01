<script lang="ts">
	import { buttonStyles, cn, CommandTrigger } from '@epicenter/ui';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';

	import microphone from '#lib/assets/studio-microphone.png';
	import { sectionHref } from '#lib/settings-sections.ts';

	let {
		model,
		onstart,
	}: {
		model?: { name: string; sizeBytes: number };
		onstart: () => void;
	} = $props();
	const start = $derived({ label: 'Get started', run: onstart });
</script>

<img src={microphone} alt="" class="size-36 drop-shadow-xl" />
<h1>Welcome to Whispering</h1>
<p>Turn your voice into text in any app.</p>
{#if model}
	<p class="text-muted-foreground max-w-sm text-sm">
		Whispering will download {model.name} ({Math.round(
			model.sizeBytes / 1_000_000,
		)} MB) once for offline dictation. No account needed.
	</p>
{/if}
<CommandTrigger
	class={cn(buttonStyles(), 'h-12 px-8 text-base')}
	command={start}
	>{start.label} <ArrowRight aria-hidden="true" /></CommandTrigger
>
{#if model}
	<a class={buttonStyles({ variant: 'link' })} href={sectionHref('dictation')}
		>Choose another model or server</a
	>
{/if}
