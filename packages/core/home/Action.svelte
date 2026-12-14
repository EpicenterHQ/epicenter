<script lang="ts">
	import { Button, Checkbox, Field, Input, RadioGroup, Textarea } from '@epicenter/ui';
	import { untrack } from 'svelte';
	import { actionBody } from '../src/blob.js';
	import type { ActionListing } from '../src/call.js';
	import { control, type InputValue, readInputValue } from './model.js';

	let { app, action, disabled, run }: {
		app: string;
		action: ActionListing;
		disabled: boolean;
		run: (body: string | FormData) => void;
	} = $props();

	// The parent keys this form by its full action address.
	const fields = untrack(() => Object.entries(action.input.properties).map(([name, schema]) => {
		const required = action.input.required.includes(name);
		return { name, schema, required, kind: control(schema), input: { enabled: required, text: '' } as InputValue };
	}));
	let values = $state(fields);
	let problem = $state('');
	function submit() {
		if (disabled) return;
		problem = '';
		try {
			const input = Object.fromEntries(values.filter(f => f.input.enabled).map(f =>
				[f.name, readInputValue(f.name, f.schema, f.input)]));
			run(actionBody(input));
		} catch (error) {
			problem = error instanceof Error ? error.message : String(error);
		}
	}
</script>

<p class="mb-5 whitespace-pre-wrap text-sm">{action.description}</p>
<div class="grid gap-5 rounded-2xl bg-card p-5">
	{#each values as field}
		{@const { name, schema, required, kind, input } = field}
		{@const hint = 'description' in schema && typeof schema.description === 'string' ? schema.description : undefined}
		<div class="grid gap-2">
			{#if !required}
				<Checkbox label={'Include ' + name} bind:checked={input.enabled} />
			{/if}
			{#if input.enabled}
				{#if Array.isArray(kind)}
					<p class="text-sm font-medium">{name}</p>
					<RadioGroup label={name} row bind:value={input.text}
						options={kind.map((item, i) => ({label: typeof item === 'string' && item ? item : JSON.stringify(item), value: String(i)}))} />
					{#if hint}<p class="type-meta">{hint}</p>{/if}
				{:else if kind === 'files' || kind === 'blob'}
					<label class="grid gap-2 text-sm">{name}
						<input type="file" multiple={kind === 'files'} bind:files={input.files} />
					</label>
					{#if hint}<p class="type-meta">{hint}</p>{/if}
				{:else}
					<Field label={name} {hint}>
						{#if kind === 'json'}
							<Textarea class="font-mono" placeholder="JSON" bind:value={input.text} />
						{:else if kind === 'text' && !('format' in schema && schema.format === 'date-time')}
							<Textarea rows={2} bind:value={input.text} />
						{:else}
							<Input type={kind === 'date' ? 'date' : 'text'} inputmode={kind === 'number' ? 'decimal' : 'text'}
								placeholder={'format' in schema && schema.format === 'date-time' ? '2026-01-30T12:00:00Z' : ' '} bind:value={input.text} />
						{/if}
					</Field>
				{/if}
			{/if}
		</div>
	{:else}
		<p class="type-meta">This action takes no input.</p>
	{/each}
	{#if problem}<p role="alert">{problem}</p>{/if}
	<Button variant="primary" {disabled} onclick={submit}>Run {app}.{action.name}</Button>
</div>
