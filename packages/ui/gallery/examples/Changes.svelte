<script lang="ts">
	import { Button, Disclosure, ToggleGroup } from '@epicenter/ui';
	let edit = $state('Short edit'),
		undone = $state(false);
</script>

<ToggleGroup.Root type="single" aria-label="Edit length" bind:value={edit}>
	<ToggleGroup.Item value="Short edit">Short edit</ToggleGroup.Item>
	<ToggleGroup.Item value="Long edit">Long edit</ToggleGroup.Item>
</ToggleGroup.Root>
<p class="mt-4 mb-3">I’ve changed the digest schedule.</p>
<div class="rounded-lg border p-4">
	<div class="flex items-center justify-between gap-3">
		<div aria-live="polite">
			{#if undone}Daily digest restored.
			{:else}
				<dl>
					<dt class="text-sm font-medium">Digest schedule</dt>
					<dd class="mt-1 text-sm">
						<span class="type-meta">Daily →</span> Every Friday
					</dd>
				</dl>
			{/if}
		</div>
		<Button
			variant="ghost"
			command={{
				label: undone ? 'Reset sample' : 'Undo',
				run: () => (undone = !undone),
			}}
		/>
	</div>
	{#if !undone && edit === 'Long edit'}
		<div class="mt-2 border-t">
			<Disclosure summary="Instruction changes">
				<dl class="text-sm">
					<dt class="type-meta">Removed</dt>
					<dd>Summarize yesterday’s messages each morning.</dd>
					<dt class="type-meta mt-3">Added</dt>
					<dd>
						Every Friday, summarize the week’s messages and highlight unanswered
						questions.
					</dd>
				</dl>
			</Disclosure>
		</div>
	{/if}
</div>
