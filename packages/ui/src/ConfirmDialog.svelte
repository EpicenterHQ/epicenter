<!--
	The one confirmation dialog, which an app mounts once, as it does `Toaster`; a screen opens it with
	`confirm()` (confirm.svelte.ts). It asks before an action that cannot be undone, such as deleting files
	from disk, and nowhere else: a deletion that can be written back happens at once and offers Undo.

	It opens with focus on its confirm button, so Enter confirms and Escape cancels, and focus goes back to
	what opened it. The confirm button is `danger`, as the Delete that opened it is, so a dangerous action
	looks the same from first press to last; Cancel is `plain`. Built on bits-ui's AlertDialog, which keeps
	Tab inside and the page behind out of reach.
-->
<script lang="ts">
	import { AlertDialog } from 'bits-ui';
	import Button from './Button.svelte';
	import { confirmation, type Confirmation } from './confirm.svelte.js';
	import { createKeyboardOverlay } from './keyboard.svelte.js';

	let yes = $state<HTMLElement | null>(null);
	// The last question stays drawn while the dialog fades out after it is answered.
	let shown = $state.raw<Confirmation>();

	createKeyboardOverlay(() => confirmation.current !== undefined);
	$effect(() => confirmation.mount());
	$effect(() => {
		if (confirmation.current) shown = confirmation.current;
	});
</script>

<AlertDialog.Root
	open={confirmation.current !== undefined}
	onOpenChange={(open) => {
		if (!open) confirmation.current?.answer(false);
	}}
>
	<AlertDialog.Portal>
		<AlertDialog.Overlay
			data-slot="confirm-overlay"
			class="data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 fixed inset-0 z-50 bg-black/50 duration-100"
		/>
		<AlertDialog.Content
			data-slot="confirm-content"
			class="data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 data-closed:zoom-out-95 data-open:zoom-in-95 bg-popover text-popover-foreground ring-foreground/10 fixed top-1/2 left-1/2 z-50 flex w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-2 rounded-lg p-6 shadow-md ring-1 outline-none duration-100"
			onOpenAutoFocus={(event) => {
				// bits-ui would focus the dialog itself, where Enter does nothing. The button is in the page a tick later.
				event.preventDefault();
				setTimeout(() => yes?.focus());
			}}
		>
			<AlertDialog.Title class="type-heading">{shown?.title}</AlertDialog.Title>
			{#if shown?.description}
				<AlertDialog.Description class="type-body text-muted-foreground">{shown.description}</AlertDialog.Description>
			{/if}
			<div class="mt-4 flex flex-wrap justify-end gap-2">
				<AlertDialog.Cancel>
					{#snippet child({ props })}
						<Button {...props} variant="ghost" onclick={() => confirmation.current?.answer(false)}>Cancel</Button>
					{/snippet}
				</AlertDialog.Cancel>
				<AlertDialog.Action>
					{#snippet child({ props })}
						<Button {...props} bind:ref={yes} variant="destructive" onclick={() => confirmation.current?.answer(true)}>
							{shown?.confirm}
						</Button>
					{/snippet}
				</AlertDialog.Action>
			</div>
		</AlertDialog.Content>
	</AlertDialog.Portal>
</AlertDialog.Root>
