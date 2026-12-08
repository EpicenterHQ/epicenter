<!--
	One shortcut's keys, as a button. Pressing it reads the next key press as
	the new shortcut: modifiers and one key, or a function key alone. Escape,
	a click elsewhere or scrolling it out of sight leaves it as it was. Only
	while it reads is every global shortcut let go, so pressing the old keys
	starts nothing.
-->
<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import { runMutation } from 'wellcrafted/query';
	import { queryClient, shortcutsMutations } from '#lib/queries.ts';
	import { isMac, shortcutLabel, shortcutOf } from '#lib/shortcut.ts';
	import Key from '../Key.svelte';

	let {
		id,
		keys,
		onchange,
	}: {
		id?: string;
		/** The shortcut now; empty for none. */
		keys: string;
		/** Hears the new shortcut. */
		onchange: (keys: string) => void;
	} = $props();

	let reading = $state(false);
	let button = $state<HTMLElement | null>(null);

	/** Rust lets every shortcut go while `on`; a page that loads again resumes them there. */
	const pause = (on: boolean) => void runMutation(queryClient, shortcutsMutations.pause, { on });

	$effect(() => {
		if (!reading) return;
		pause(true);
		const read = (event: KeyboardEvent) => {
			event.preventDefault();
			event.stopPropagation();
			if (event.code === 'Escape') return void (reading = false);
			const pressed = shortcutOf(event);
			if (!pressed) return;
			reading = false;
			if (pressed !== keys) onchange(pressed);
		};
		window.addEventListener('keydown', read, true);
		// Settings scrolls: a button no longer seen must not go on taking keys.
		const seen = new IntersectionObserver(([entry]) => {
			if (!entry?.isIntersecting) reading = false;
		});
		if (button) seen.observe(button);
		return () => {
			seen.disconnect();
			window.removeEventListener('keydown', read, true);
			pause(false);
		};
	});
</script>

<Button
	{id}
	bind:ref={button}
	variant="outline"
	size="sm"
	class="min-w-24"
	aria-label={reading ? 'Press the new shortcut' : `Change shortcut${keys ? `, now ${shortcutLabel(keys, isMac())}` : ''}`}
	onclick={() => (reading = !reading)}
	onblur={() => (reading = false)}
>
	{#if reading}
		<span class="text-muted-foreground">Press the keys…</span>
	{:else if keys}
		<Key keys={shortcutLabel(keys, isMac())} class="border-0 bg-transparent px-0" />
	{:else}
		<span class="text-muted-foreground">Set a shortcut</span>
	{/if}
</Button>
