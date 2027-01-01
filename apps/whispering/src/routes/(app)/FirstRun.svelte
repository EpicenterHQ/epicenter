<script lang="ts">
	import type { ModelInfo } from '@epicenter/transcription/bindings';
	import { buttonStyles, cn, CommandTrigger } from '@epicenter/ui';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';

	import microphone from '#lib/assets/studio-microphone.png';
	import { modelSize } from '#lib/models.tauri.ts';
	import { sectionHref } from '#lib/settings-sections.ts';

	let {
		model,
		onstart,
	}: {
		model?: ModelInfo;
		onstart: () => void;
	} = $props();
	const start = $derived({ label: 'Get started', run: onstart });
</script>

<img src={microphone} alt="" class="size-36 drop-shadow-xl" />
<h1>Welcome to Whispering</h1>
<p>Turn your voice into text in any app.</p>
{#if model}
	<p class="text-muted-foreground max-w-sm text-sm">
		Whispering will download {model.name} ({modelSize(model)}) once for offline
		dictation. No account needed.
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
