<script lang="ts">
	import { Button } from '@epicenter/ui';
	import { toast } from 'svelte-sonner';

	import { commands } from '#lib/bindings.gen.ts';

	let {
		kind,
		primary = false,
		row = false,
	}: {
		row?: boolean;
		primary?: boolean;
		kind: 'microphone' | 'accessibility';
	} = $props();
	const mic = $derived(kind === 'microphone');
</script>

<div
	class={row
		? 'flex flex-col items-start gap-2 px-4 py-3.5'
		: 'flex max-w-sm flex-col items-center gap-2 text-center'}
>
	<p class="text-muted-foreground text-sm">
		{mic
			? 'To record your voice, turn on Whispering under Privacy & Security → Microphone.'
			: 'Allow Whispering in Privacy & Security → Accessibility to paste automatically. Until then, paste manually.'}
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
