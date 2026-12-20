<script lang="ts">
	import {
		Button,
		ConfirmDialog,
		Dialog,
		ExpandableSection,
		Field,
		Input,
		Popover,
		Toaster,
		confirm,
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
			<Dialog.Root bind:open={editing} onOpenChange={(open) => { if (open) draft = title; }}>
				<Dialog.Trigger>
					{#snippet child({ props })}
						<Button {...props} variant="outline">Rename</Button>
					{/snippet}
				</Dialog.Trigger>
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
						<Field label="Recording title"><Input bind:value={draft} /></Field>
						<div class="flex justify-end gap-2">
							<Button variant="outline" onclick={() => (editing = false)}>Cancel</Button>
							<Button type="submit" disabled={!draft.trim()}>Save</Button>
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
			<Button variant="destructive" onclick={remove}>Delete recording</Button>
		</ExpandableSection>
	</div>
{/if}
<ConfirmDialog />
<Toaster />
