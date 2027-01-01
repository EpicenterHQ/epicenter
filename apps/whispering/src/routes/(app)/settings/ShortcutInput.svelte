<!--
	One shortcut's keys, as a button. Pressing it reads the next key press as
	the new shortcut: modifiers and one key, or a function key alone. Escape
	or a click elsewhere leaves it as it was. The global shortcuts stay held
	meanwhile: pressing the current one records as it always does, and
	the cancel shortcut discards that recording.
-->
<script lang="ts">
	import { buttonStyles, cn, Shortcut } from '@epicenter/ui';

	import { isMac, shortcutLabel, shortcutOf } from '#lib/shortcut.ts';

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

	$effect(() => {
		if (!reading) return;
		const read = (event: KeyboardEvent) => {
			event.preventDefault();
			event.stopPropagation();
			if (
				event.code === 'Escape' &&
				!event.metaKey &&
				!event.altKey &&
				!event.ctrlKey &&
				!event.shiftKey
			)
				return void (reading = false);
			const pressed = shortcutOf(event);
			if (!pressed) return;
			reading = false;
			if (pressed !== keys) onchange(pressed);
		};
		window.addEventListener('keydown', read, true);
		return () => window.removeEventListener('keydown', read, true);
	});
</script>

<button
	type="button"
	{id}
	data-slot="button"
	class={cn(buttonStyles({ variant: 'outline' }), 'min-w-24')}
	aria-label={reading
		? 'Press the new shortcut'
		: `Change shortcut${keys ? `, now ${shortcutLabel(keys, isMac())}` : ''}`}
	onclick={(event) => {
		// Keep this click local. Safari also needs explicit focus for blur to cancel capture.
		event.stopPropagation();
		event.currentTarget.focus();
		reading = !reading;
	}}
	onblur={() => (reading = false)}
>
	{#if reading}
		<span class="text-muted-foreground">Press the keys…</span>
	{:else if keys}
		<Shortcut label={shortcutLabel(keys, isMac())} />
	{:else}
		<span class="text-muted-foreground">Set a shortcut</span>
	{/if}
</button>
