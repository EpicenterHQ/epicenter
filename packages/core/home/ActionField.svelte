<script lang="ts">
	import { Checkbox, Field, Input, RadioGroup, Textarea } from '@epicenter/ui';

	import type { FormField } from './model.js';

	let { field = $bindable() }: { field: FormField } = $props();
</script>

<div class="grid gap-2">
	{#if field.include !== undefined}
		<Field layout="inline" label={'Include ' + field.name}>
			<Checkbox bind:checked={field.include} />
		</Field>
	{/if}
	{#if field.include !== false}
		{#if field.kind === 'files' || field.kind === 'blob'}
			<label class="grid gap-2 text-sm"
				>{field.name}
				<input
					type="file"
					multiple={field.kind === 'files'}
					bind:files={field.files}
				/>
			</label>
			{#if field.hint}<p class="type-meta">{field.hint}</p>{/if}
		{:else}
			<Field label={field.name} hint={field.hint}>
				{#if field.kind === 'choice'}
					<RadioGroup.Root class="flex flex-wrap" bind:value={field.text}>
						{#each field.options as { value, label } (value)}
							<label><RadioGroup.Item {value} /> {label}</label>
						{/each}
					</RadioGroup.Root>
				{:else if field.kind === 'json'}
					<Textarea
						class="font-mono"
						placeholder="JSON"
						bind:value={field.text}
					/>
				{:else if field.kind === 'text'}
					<Textarea rows={2} bind:value={field.text} />
				{:else}
					<Input
						type={field.kind === 'date' ? 'date' : 'text'}
						inputmode={field.kind === 'number' ? 'decimal' : 'text'}
						placeholder={field.kind === 'date-time'
							? '2026-01-30T12:00:00Z'
							: ' '}
						bind:value={field.text}
					/>
				{/if}
			</Field>
		{/if}
	{/if}
</div>
