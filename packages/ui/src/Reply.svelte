<!--
	The reply box in a Bar: the text box, prepared replies as chips above it, tools and Send inside it.
	It owns the keys. Enter sends with a real keyboard and adds a line on a phone, where Return belongs to
	the on-screen keyboard; ⌘Enter or Ctrl+Enter always sends; Shift+Enter always adds a line. While focus is
	outside any text box, 1 to 9 (optionally after r) pick a chip, which appends by default and puts the caret in the box. A chip
	marked `check` says "Check first": a reply that guesses, which the app never pre-fills.

	The app owns the text: `onsend` gets it, and the app empties `value` when it has taken it. When a send
	opens the next conversation with its best reply already in the box, the app moves focus to the list or heading, so
	a second Enter cannot send the next person's reply. Use one Reply with chips on a screen, since the number
	keys are the whole window's.
-->
<script lang="ts" module>
	/** A prepared reply: its words, or its words with a shorter label, or marked as one to check first. */
	export type ReplyChip =
		string | { text: string; label?: string; check?: boolean };
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';

	import Badge from './Badge.svelte';
	import { activeElement } from './browser.svelte.js';
	import type { Command } from './commands.js';
	import {
		formatShortcut,
		isSelectTarget,
		isTypingTarget,
	} from './keyboard.js';
	import {
		createKeyboardOverlay,
		useCommands,
		useKeyboard,
	} from './keyboard.svelte.js';
	import Button from './NativeButton.svelte';
	import Shortcut from './Shortcut.svelte';

	let {
		value = $bindable(''),
		chips = [],
		digitPrefix = '',
		sending = false,
		pendingLabel,
		disabled = false,
		readonly = false,
		label,
		placeholder,
		primary: action,
		exclusive = false,
		sendLabel: legacyLabel = 'Send',
		sendShortcut: legacyShortcut,
		sendable,
		onpick,
		onsend,
		tools,
		actions,
		ref = $bindable(null),
	}: {
		value?: string;
		chips?: readonly ReplyChip[];
		digitPrefix?: '' | 'r ';
		/** Handle choosing a complete reply instead of appending its words to the draft. */
		onpick?: (text: string) => void;
		/** A send is on its way: Send waits, and says so. */
		sending?: boolean;
		/** Work in the primary button that blocks submission, such as "Transcribing…". */
		pendingLabel?: string;
		disabled?: boolean;
		/** The words stay on show but cannot change, such as while a recording runs. */
		readonly?: boolean;
		/** The box's accessible name, and its placeholder unless `placeholder` is given. */
		label: string;
		placeholder?: string;
		/** Only this composer and its tools handle shortcuts, for example during recording. */
		exclusive?: boolean;
		/** At the start of the box's bottom row: a model picker, record, attach. */
		tools?: Snippet;
		/** Buttons just before Send, at the end of that row. */
		actions?: Snippet;
		ref?: HTMLTextAreaElement | null;
	} & (
		| {
				/** The form submits this action. Its disabled state decides availability, even without text. */
				primary: Extract<Command, { run: () => void }> | null;
				onsend?: never;
				sendLabel?: never;
				sendShortcut?: never;
				sendable?: never;
		  }
		| {
				primary?: never;
				onsend: (text: string) => void;
				sendLabel?: string | null;
				sendShortcut?: string;
				sendable?: boolean;
		  }
	) = $props();

	// Leave Return to the on-screen keyboard on touch devices.
	const desktopTyping = new MediaQuery(
		'(hover: hover) and (pointer: fine) and (not (any-pointer: coarse))',
	);
	// Modifier+Enter remains available when the caller advertises an additional page shortcut.
	const sendKey = formatShortcut('mod+enter');
	const prepared = $derived(
		chips.map((chip) => (typeof chip === 'string' ? { text: chip } : chip)),
	);
	const sendLabel = $derived(
		action === undefined ? legacyLabel : (action?.label ?? null),
	);
	const sendShortcut = $derived(action?.shortcut ?? legacyShortcut);
	const pending = $derived(
		action?.pending
			? action.label
			: (pendingLabel ?? (sending ? 'Sending…' : undefined)),
	);
	const canSend = $derived(
		sendLabel !== null &&
			!disabled &&
			pending === undefined &&
			(action ? !action.disabled : (sendable ?? value.trim() !== '')),
	);

	let primary = $state<HTMLElement | null>(null);

	// Read browser focus from its owner so the primary button advertises only the key that works right now.
	const buttonShortcut = $derived.by(() => {
		const active = activeElement.current;
		const inEditor = !!ref && active === ref && !readonly;
		if (sendShortcut === undefined) {
			const enterSubmits =
				(inEditor && desktopTyping.current) ||
				(!!primary && active === primary);
			return enterSubmits ? 'Enter' : 'mod+enter';
		}
		return inEditor ? 'mod+enter' : sendShortcut;
	});

	/** Restore focus after a tool disappears, without scrolling the conversation. */
	export function focusPrimary() {
		primary?.focus({ preventScroll: true });
	}

	export function focusEditor() {
		ref?.focus({ preventScroll: true });
	}

	function send() {
		if (!canSend) return;
		if (action) action.run();
		else onsend?.(value);
	}

	createKeyboardOverlay(() => exclusive, { inheritWhenInactive: true });
	useCommands(() => (action ? [{ ...action, disabled: !canSend }] : []), {
		control: () => primary,
	});
	useKeyboard(
		{
			'mod+enter': (event) => {
				if (isTypingTarget(event.target) || isSelectTarget(event.target))
					return false;
				send();
			},
		},
		{
			when: () => !!action,
			control: () => primary,
			describe: () => (canSend ? action?.label : false),
		},
	);

	function pick(text: string) {
		if (disabled || readonly) return;
		if (onpick) onpick(text);
		else value = value ? value + (/\s$/.test(value) ? '' : ' ') + text : text;
		ref?.focus();
		// After the new text is in the box, so the caret lands at its end.
		queueMicrotask(() =>
			ref?.setSelectionRange(ref.value.length, ref.value.length),
		);
	}

	const digit = (index: number) => digitPrefix + (index + 1);
	useKeyboard(
		() => {
			if (disabled || readonly) return;
			return {
				i: exclusive ? undefined : () => ref?.focus(),
				...Object.fromEntries(
					prepared
						.slice(0, 9)
						.map((chip, index) => [digit(index), () => pick(chip.text)]),
				),
			};
		},
		{ describe: (key) => (key === 'i' ? label : 'Insert suggested reply') },
	);
</script>

<form
	data-slot="reply"
	class="reply"
	tabindex="-1"
	aria-label={label}
	onsubmit={(event) => {
		event.preventDefault();
		send();
	}}
>
	{#if prepared.length}
		<div class="reply-chips" role="group" aria-label="Prepared replies">
			{#each prepared as chip, index (chip.text)}
				<Button
					type="button"
					variant="outline"
					size="sm"
					class="chip"
					disabled={disabled || readonly}
					aria-keyshortcuts={index < 9 ? digit(index) : undefined}
					onclick={() => pick(chip.text)}
				>
					{#if index < 9}<Shortcut keys={digit(index)} />{/if}
					<span class="chip-text">{chip.label ?? chip.text}</span>
					{#if chip.check}<Badge tone="warning">Check first</Badge>{/if}
				</Button>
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
			{readonly}
			onkeydown={(event) => {
				// A held key never sends twice.
				if (
					event.key !== 'Enter' ||
					event.repeat ||
					event.isComposing ||
					event.keyCode === 229 ||
					event.shiftKey ||
					event.altKey
				)
					return;
				// Bare Enter submits only a desktop text/file send, never a read-only box or an alternate action like Record.
				if (
					!(event.metaKey || event.ctrlKey) &&
					(!desktopTyping.current || readonly || sendShortcut !== undefined)
				)
					return;
				event.preventDefault();
				send();
			}}></textarea>
		<div class="reply-tools">
			{@render tools?.()}
			<div class="reply-actions">
				{@render actions?.()}
				{#if sendLabel !== null}
					<Button
						bind:ref={primary}
						variant="raised"
						type="submit"
						onkeydown={(event) => {
							// Holding Enter through a change from Record to Stop must not press Stop.
							if (event.key === 'Enter' && event.repeat) event.preventDefault();
						}}
						disabled={!canSend && pending === undefined}
						pending={pending !== undefined}
						aria-keyshortcuts="Meta+Enter Control+Enter{sendShortcut
							? ` ${sendShortcut}`
							: ''}"
						title={pending ??
							`${sendLabel} (${sendShortcut ? `${sendShortcut}, ` : ''}${desktopTyping.current && !readonly && !sendShortcut ? 'Enter in the box, ' : ''}${sendKey})`}
					>
						{pending ?? sendLabel}
						{#if pending === undefined}<Shortcut keys={buttonShortcut} />{/if}
					</Button>
				{/if}
			</div>
		</div>
	</div>
</form>
