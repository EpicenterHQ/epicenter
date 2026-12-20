<!--
	The one confirmation dialog, which an app mounts once, as it does `Toaster`; a screen opens it with
	`confirm()` (confirm.svelte.ts). It asks before an action that cannot be undone, such as deleting files
	from disk, and nowhere else: a deletion that can be written back happens at once and offers Undo.

	It opens with focus on its confirm button, so Enter confirms and Escape cancels, and focus goes back to
	what opened it. Only this final, irreversible step gets a solid red face.
	Built on bits-ui's AlertDialog, which keeps Tab inside and the page behind out of reach.
-->
<script lang="ts">
	import { AlertDialog } from 'bits-ui';
	import { onMount } from 'svelte';
	import { defaultKeyboard, focusDialogOpener } from './keyboard.js';
	import Button from './Button.svelte';
	import { confirmation, type Confirmation } from './confirm.svelte.js';
	import { createKeyboardOverlay } from './keyboard.svelte.js';

	let yes = $state<HTMLElement | null>(null);
	// The last question stays drawn while the dialog fades out after it is answered.
	let shown = $state.raw<Confirmation>();

	createKeyboardOverlay(() => confirmation.current !== undefined);
	onMount(defaultKeyboard.listen);
	$effect.pre(() => {
		if (confirmation.current) focusDialogOpener();
	});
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
			data-slot="alert-dialog-overlay"
			class="data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 fixed inset-0 z-50 bg-black/10 supports-backdrop-filter:backdrop-blur-xs duration-100"
		/>
		<AlertDialog.Content
			data-slot="alert-dialog-content"
			class="data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 data-closed:zoom-out-95 data-open:zoom-in-95 bg-popover text-popover-foreground ring-foreground/10 fixed top-1/2 left-1/2 z-50 grid w-[calc(100vw-2rem)] max-w-xs sm:max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto -translate-x-1/2 -translate-y-1/2 gap-6 rounded-xl p-6 ring-1 outline-none duration-100"
			onOpenAutoFocus={(event) => {
				// bits-ui would focus the dialog itself, where Enter does nothing. The button is in the page a tick later.
				event.preventDefault();
				setTimeout(() => yes?.focus());
			}}
		>
			<div class="grid gap-1.5 text-center sm:text-left">
				<AlertDialog.Title data-slot="alert-dialog-title" class="text-lg font-medium">{shown?.title}</AlertDialog.Title>
				{#if shown?.description}
					<AlertDialog.Description data-slot="alert-dialog-description" class="text-sm text-balance text-muted-foreground md:text-pretty">{shown.description}</AlertDialog.Description>
				{/if}
			</div>
			<div class="flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
				<AlertDialog.Cancel>
					{#snippet child({ props })}
						<Button {...props} variant="outline" onclick={() => confirmation.current?.answer(false)}>Cancel</Button>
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
