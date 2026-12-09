<!--
	The reply box in a Bar: the text box, prepared replies as chips above it, tools and Send inside it.
	It owns the keys. Enter sends with a real keyboard and adds a line on a phone, where Return belongs to
	the on-screen keyboard; ⌘Enter or Ctrl+Enter always sends; Shift+Enter always adds a line. While focus is
	outside any text box, 1 to 9 pick a chip, which replaces the text and puts the caret in the box. A chip
	marked `check` says "Check first": a reply that guesses, which the app never pre-fills.

	The app owns the text: `onsend` gets it, and the app empties `value` when it has taken it. When a send
	opens the next conversation with its best reply already in the box, the app moves focus to the list, so
	a second Enter cannot send the next person's reply. Use one Reply with chips on a screen, since the number
	keys are the whole window's.
-->
<script lang="ts" module>
	/** A prepared reply: its words, or its words with a shorter label, or marked as one to check first. */
	export type ReplyChip = string | { text: string; label?: string; check?: boolean };
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import Button from './Button.svelte';
	import Tag from './Tag.svelte';

	let { value = $bindable(''), chips = [], sending = false, disabled = false, label, placeholder, onsend, tools, ref = $bindable(null) }: {
		value?: string;
		chips?: readonly ReplyChip[];
		/** A send is on its way: Send waits, and says so. */
		sending?: boolean;
		disabled?: boolean;
		/** The box's accessible name, and its placeholder unless `placeholder` is given. */
		label: string;
		placeholder?: string;
		onsend: (text: string) => void;
		/** Beside Send inside the box: a model picker, record, attach. */
		tools?: Snippet;
		ref?: HTMLTextAreaElement | null;
	} = $props();

	// Leave Return to the on-screen keyboard on touch devices.
	const desktopTyping = new MediaQuery('(hover: hover) and (pointer: fine) and (not (any-pointer: coarse))');
	const prepared = $derived(chips.map((chip) => (typeof chip === 'string' ? { text: chip } : chip)));
	const canSend = $derived(!disabled && !sending && value.trim() !== '');

	function send() {
		if (canSend) onsend(value);
	}

	function pick(text: string) {
		if (disabled) return;
		value = text;
		ref?.focus();
		// After the new text is in the box, so the caret lands at its end.
		queueMicrotask(() => ref?.setSelectionRange(text.length, text.length));
	}

	function pickByNumber(event: KeyboardEvent) {
		if (!prepared.length || disabled || event.defaultPrevented || event.repeat || event.isComposing ||
			event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
		if (event.composedPath().some((target) => target instanceof Element &&
			target.matches('input, textarea, select, [contenteditable], [role="textbox"], [role="combobox"]'))) return;
		const chip = /^[1-9]$/.test(event.key) ? prepared[Number(event.key) - 1] : undefined;
		if (!chip) return;
		event.preventDefault();
		pick(chip.text);
	}
</script>

<svelte:window onkeydown={pickByNumber} />

<form data-slot="reply" class="reply" onsubmit={(event) => { event.preventDefault(); send(); }}>
	{#if prepared.length}
		<div class="reply-chips" role="group" aria-label="Prepared replies">
			{#each prepared as chip, index (chip.text)}
				<button type="button" class="flat flat-tint chip" aria-pressed={value === chip.text} {disabled}
					aria-keyshortcuts={index < 9 ? String(index + 1) : undefined} onclick={() => pick(chip.text)}>
					{#if index < 9}<kbd>{index + 1}</kbd>{/if}
					<span class="chip-text">{chip.label ?? chip.text}</span>
					{#if chip.check}<Tag tone="warning">Check first</Tag>{/if}
				</button>
			{/each}
		</div>
	{/if}
	<div class="reply-box">
		<textarea
			bind:this={ref}
			bind:value
			class="reply-input"
			rows="1"
			aria-label={label}
			placeholder={placeholder ?? label}
			enterkeyhint={desktopTyping.current ? 'send' : 'enter'}
			{disabled}
			onkeydown={(event) => {
				// A held key never sends twice.
				if (event.key !== 'Enter' || event.repeat || event.isComposing || event.keyCode === 229 || event.shiftKey) return;
				if (!(event.metaKey || event.ctrlKey) && !desktopTyping.current) return;
				event.preventDefault();
				send();
			}}
		></textarea>
		<div class="reply-tools">
			{@render tools?.()}
			<div class="reply-actions">
				<Button variant="primary" type="submit" disabled={!canSend} pending={sending}>{sending ? 'Sending…' : 'Send'}</Button>
			</div>
		</div>
	</div>
</form>
