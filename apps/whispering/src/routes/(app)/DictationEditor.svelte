<script lang="ts" module>
	import type { Dictation } from '#lib/bindings.gen.ts';

	export type Draft = Dictation | { body: string; at: number | null };
</script>

<script lang="ts">
	import { Button, Dialog, Textarea } from '@epicenter/ui';
	import { toast } from 'svelte-sonner';
	import { runMutation } from 'wellcrafted/query';
	import { dictationsMutations, queryClient } from '#lib/queries.ts';

	let { onview }: { onview: (id: string) => void } = $props();
	let visible = $state(false);
	let draft = $state.raw<Draft>({ body: '', at: null });
	const saved = $derived('id' in draft ? draft : undefined);
	let text = $state('');
	let pending = $state(false);
	let deleting = $state(false);
	let failure = $state('');
	const title = $derived(deleting ? 'Delete this saved text?' : saved ? 'Edit saved text' : 'Save text');

	export function open(item: Draft, remove = false) {
		if (pending) return;
		draft = item;
		text = item.body;
		deleting = remove;
		failure = '';
		visible = true;
	}

	async function save() {
		if (pending) return;
		pending = true;
		const result = saved
			? await runMutation(queryClient, dictationsMutations.change, { item: saved, body: deleting ? null : text })
			: await runMutation(queryClient, dictationsMutations.keep, { body: text, at: draft.at ?? null });
		pending = false;
		if (result.error) {
			failure = result.error.message;
			if (!visible) toast.error(failure);
			return;
		}
		visible = false;
		const id = result.data;
		if (typeof id === 'string') {
			toast.success('Text saved', { action: { label: 'View in Saved text', onClick: () => onview(id) } });
		}
	}
</script>

<Dialog bind:open={visible} label={title}>
	<div class="flex flex-col gap-4 p-5">
		<div class="space-y-1">
			<h2 class="text-lg font-semibold">{title}</h2>
			<p class="text-sm text-muted-foreground">
				{#if deleting}
					This deletes the local copy. The recording stays unchanged.
					{#if saved?.delivery}Any pending retry is removed. A copy already sent to Epicenter stays there.{/if}
				{:else if saved}
					Editing this text leaves the recording unchanged.
					{#if saved?.delivery}Changes stay on this device.{/if}
				{:else}
					Save an editable copy on this device. Deleting the recording won’t delete this text.
				{/if}
			</p>
		</div>
		{#if deleting}
			<p class="line-clamp-3 whitespace-pre-wrap wrap-anywhere">{saved?.body}</p>
		{:else}
			<Textarea aria-label="Text to save" class="max-h-[42vh] min-h-36 text-base" bind:value={text} disabled={pending} />
		{/if}
		{#if failure}<p role="alert" class="text-sm text-destructive">{failure}</p>{/if}
		<div class="flex flex-wrap justify-end gap-2">
			<Button variant="plain" disabled={pending} onclick={() => (visible = false)}>Cancel</Button>
			{#if deleting}
				<Button variant="danger" {pending} onclick={save}>Delete</Button>
			{:else}
				<Button variant="primary" {pending} disabled={!text.trim() || text === saved?.body} onclick={save}>Save</Button>
			{/if}
		</div>
	</div>
</Dialog>
