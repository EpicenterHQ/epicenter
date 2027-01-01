<script lang="ts">
	import { Button } from '@epicenter/ui';
	import { toast } from 'svelte-sonner';

	import { commands } from '#lib/bindings.gen.ts';

	let {
		kind,
		primary = false,
	}: { primary?: boolean; kind: 'microphone' | 'accessibility' } = $props();
	const mic = $derived(kind === 'microphone');
</script>

<div class="flex max-w-sm flex-col items-center gap-2 text-center">
	<p class="text-muted-foreground text-sm">
		{mic
			? 'To record your voice, turn on Whispering under Privacy & Security → Microphone.'
			: 'To paste at your cursor, turn on Whispering under Privacy & Security → Accessibility. Until then, paste from the clipboard yourself.'}
	</p>
	<Button
		variant={primary ? 'default' : 'outline'}
		class={primary ? 'h-12 px-6 text-base' : ''}
		command={{
			label: `Open ${mic ? 'Microphone' : 'Accessibility'} Settings`,
			run: async () => {
				const { error } = await (mic
					? commands.microphoneAllow()
					: commands.pasteAsk());
				if (error) toast.error(error);
			},
		}}
	/>
</div>
