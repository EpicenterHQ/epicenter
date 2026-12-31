<script lang="ts">
	import {
		Button,
		buttonStyles,
		confirm,
		ConfirmDialog,
		Dialog,
		ExpandableSection,
		Field,
		Input,
		Popover,
		Toaster,
	} from '@epicenter/ui';
	import { toast } from 'svelte-sonner';
	let title = $state('Interview with Ada');
	let draft = $state('');
	let editing = $state(false);
	let deleted = $state(false);

	async function remove() {
		if (
			await confirm({
				title: 'Delete this recording?',
				description: 'The audio and transcript will be removed permanently.',
				confirm: 'Delete',
			})
		) {
			deleted = true;
			toast.success('Recording deleted');
		}
	}
</script>

{#if deleted}
	<p class="type-meta">No recordings left.</p>
{:else}
	<div class="grid gap-4">
		<h3 class="text-lg font-semibold">{title}</h3>
		<div class="flex flex-wrap gap-2">
			<Dialog.Root
				bind:open={editing}
				onOpenChange={(open) => {
					if (open) draft = title;
				}}
			>
				<Dialog.Trigger variant="outline">Rename</Dialog.Trigger>
				<Dialog.Content aria-label="Rename recording">
					<form
						class="grid gap-4"
						onsubmit={(event) => {
							event.preventDefault();
							title = draft.trim();
							editing = false;
							toast.success('Recording renamed');
						}}
					>
						<Field.Field data-invalid={!draft.trim()}>
							<Field.Label for="recording-title">Recording title</Field.Label>
							<Input
								id="recording-title"
								bind:value={draft}
								aria-invalid={!draft.trim()}
								aria-describedby={draft.trim() ? undefined : 'title-error'}
							/>
							{#if !draft.trim()}
								<Field.Error id="title-error">Enter a title.</Field.Error>
							{/if}
						</Field.Field>
						<div class="flex justify-end gap-2">
							<Dialog.Close variant="outline">Cancel</Dialog.Close>
							<button
								class={buttonStyles()}
								type="submit"
								disabled={!draft.trim()}
							>
								Save
							</button>
						</div>
					</form>
				</Dialog.Content>
			</Dialog.Root>
			<Popover.Root>
				<Popover.Trigger>Details</Popover.Trigger>
				<Popover.Content aria-label="Recording details">
					<p>8 minutes, recorded with the built-in microphone.</p>
				</Popover.Content>
			</Popover.Root>
		</div>
		<ExpandableSection title="Storage" framed={false}>
			<Button
				variant="destructive"
				command={{ label: 'Delete recording', run: remove }}
			/>
		</ExpandableSection>
	</div>
{/if}
<ConfirmDialog />
<Toaster />
