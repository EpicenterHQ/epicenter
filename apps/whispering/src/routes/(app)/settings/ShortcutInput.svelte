<script lang="ts">
	import { Button, Popover, Shortcut } from '@epicenter/ui';

	import { isMac, shortcutLabel, shortcutOf } from '#lib/shortcut.ts';

	let {
		id,
		keys,
		defaultKeys,
		onchange,
	}: {
		id: string;
		keys: string;
		defaultKeys: string;
		onchange: (keys: string) => void;
	} = $props();

	let open = $state(false);
	let panel = $state<HTMLDivElement | null>(null);

	function choose(next: string) {
		open = false;
		if (keys !== next) onchange(next);
	}

	$effect(() => {
		if (!open) return;
		const read = (event: KeyboardEvent) => {
			// Leave Escape, Tab and button activation to the popover.
			const pressed = shortcutOf(event);
			const clear =
				event.code === 'Backspace' &&
				!event.metaKey &&
				!event.ctrlKey &&
				!event.altKey &&
				!event.shiftKey;
			if (!clear && !pressed) return;
			event.preventDefault();
			event.stopPropagation();
			if (!event.repeat) choose(pressed ?? '');
		};
		window.addEventListener('keydown', read, true);
		return () => window.removeEventListener('keydown', read, true);
	});
</script>

<Popover.Root bind:open>
	<Popover.Trigger {id} variant="outline" class="min-w-24">
		{#if keys}
			<Shortcut label={shortcutLabel(keys, isMac())} />
		{:else}
			Set a shortcut
		{/if}
	</Popover.Trigger>
	<Popover.Content
		bind:ref={panel}
		align="end"
		aria-label="Edit shortcut"
		onOpenAutoFocus={(event) => {
			// Enter should never clear a shortcut just because the editor opened.
			event.preventDefault();
			panel?.focus();
		}}
	>
		<div class="flex flex-col gap-1">
			<p class="font-medium">Press a new shortcut</p>
			<p class="text-muted-foreground">
				Backspace clears it. Escape keeps the current shortcut.
			</p>
		</div>
		<div class="flex flex-wrap items-center justify-between gap-2">
			<Button
				variant="ghost"
				command={{ label: 'Clear', disabled: !keys, run: () => choose('') }}
			/>
			<Button
				variant="outline"
				command={{
					label: 'Reset',
					disabled: keys === defaultKeys,
					run: () => choose(defaultKeys),
				}}
			/>
		</div>
	</Popover.Content>
</Popover.Root>
