<script lang="ts">
	import { Button, Checkbox, Dialog, Field, Input, RadioGroup, Textarea } from '@epicenter/ui';
	import { untrack } from 'svelte';
	import { actionBody } from '../src/blob.js';
	import type { ConsoleAction } from './discovery.js';
	import { control, type InputValue, readInputValue } from './model.js';

	let { action, disabled, run }: {
		action: ConsoleAction;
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
	const confirmation = $derived(action.confirm);
	let pending = $state.raw<{ body: string | FormData; fields: [string, unknown][] }>();

	function submit() {
		if (disabled || pending) return;
		problem = '';
		try {
			const input = Object.fromEntries(values.filter(f => f.input.enabled).map(f =>
				[f.name, readInputValue(f.name, f.schema, f.input)]));
			const body = actionBody(input);
			if (confirmation) pending = { body, fields: Object.entries(input) };
			else run(body);
		} catch (error) {
			problem = error instanceof Error ? error.message : String(error);
		}
	}

	function confirm() {
		if (!pending || disabled) return;
		const { body } = pending;
		pending = undefined;
		run(body);
	}

	function preview(value: unknown) {
		if (typeof value === 'string') return value || '""';
		return JSON.stringify(value, (_, item) => item instanceof File
			? { file: item.name, bytes: item.size, type: item.type }
			: item, 2);
	}
</script>

<p class="mb-5 whitespace-pre-wrap text-sm">{action.description}</p>
<div class="grid gap-5 rounded-2xl bg-card p-5">
	{#each values as field}
		{@const { name, schema, required, kind, input } = field}
		{@const hint = 'description' in schema && typeof schema.description === 'string' ? schema.description : undefined}
		<div class="grid gap-2">
			{#if !required}
				<Field layout="inline" label={'Include ' + name}>
					<Checkbox bind:checked={input.enabled} />
				</Field>
			{/if}
			{#if input.enabled}
				{#if Array.isArray(kind)}
					<Field label={name} {hint}>
						<RadioGroup.Root class="flex flex-wrap gap-x-5" bind:value={input.text}>
							{#each kind as item, i}
								<label class="flex items-center gap-2 text-sm">
									<RadioGroup.Item value={String(i)} />
									{typeof item === 'string' && item ? item : JSON.stringify(item)}
								</label>
							{/each}
						</RadioGroup.Root>
					</Field>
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
	<div class="grid gap-2">
		{#if action.readOnly}<p class="type-meta">Read only</p>{/if}
		<Button variant={confirmation?.danger ? 'destructive' : 'default'} {disabled} onclick={submit}>
			{confirmation ? 'Review' : action.title}
		</Button>
	</div>
</div>

<Dialog.Root bind:open={() => !!pending, open => { if (!open) pending = undefined; }}>
	<Dialog.Content aria-label="Review {action.title}">
		{#if pending && confirmation}
			<div class="grid min-w-0 gap-5">
				<div>
					<h2 class="type-heading">{action.title}</h2>
					<p class="type-meta">{action.address}</p>
					{#if action.detail}<p class="type-meta">{action.detail}</p>{/if}
				</div>
				{#if !pending.fields.length && !confirmation.warning}
					<p class="text-sm">{action.description}</p>
				{/if}
				{#if pending.fields.length}
					<dl class="grid min-w-0 gap-3">
						{#each pending.fields as [name, value]}
							<div class="min-w-0">
								<dt class="type-meta">{name}</dt>
								<dd class="whitespace-pre-wrap [overflow-wrap:anywhere]">{preview(value)}</dd>
							</div>
						{/each}
					</dl>
				{/if}
				{#if confirmation.warning}<p class="text-sm">{confirmation.warning}</p>{/if}
				<div class="flex flex-wrap justify-end gap-2">
					<Dialog.Close>Cancel</Dialog.Close>
					<Button variant={confirmation.danger ? 'destructive' : 'default'} {disabled} onclick={confirm}>
						{confirmation.label}
					</Button>
				</div>
			</div>
		{/if}
	</Dialog.Content>
</Dialog.Root>
