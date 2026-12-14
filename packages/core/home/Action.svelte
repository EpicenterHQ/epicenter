<script lang="ts">
	import { Button, Checkbox, Dialog, Field, Input, RadioGroup, Textarea } from '@epicenter/ui';
	import { untrack } from 'svelte';
	import { actionBody } from '../src/blob.js';
	import type { ActionListing, ConsoleEntry } from '../src/call.js';
	import { control, type InputValue, readInputValue } from './model.js';

	let { app, action, options, disabled, run }: {
		app: string;
		action: ActionListing;
		options?: ConsoleEntry;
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
	const effect = $derived(options?.effect);
	const address = $derived(app + '.' + action.name);
	const review = $derived.by(() => {
		switch (effect) {
			case 'read':
			case 'write':
				return;
			case 'delete':
				return { label: 'Review deletion', confirm: 'Delete', warning: 'The console cannot undo this deletion.' };
			case 'send':
				return { label: 'Review before sending', confirm: 'Send', warning: 'Check the destination and contents. You may not be able to take this back.' };
			default:
				return { label: 'Review action', confirm: 'Run ' + address, warning: 'This action has no declared effect. Check what it does before running it.' };
		}
	});
	let pending = $state.raw<{ body: string | FormData; fields: [string, unknown][] }>();

	function submit() {
		if (disabled || pending) return;
		problem = '';
		try {
			const input = Object.fromEntries(values.filter(f => f.input.enabled).map(f =>
				[f.name, readInputValue(f.name, f.schema, f.input)]));
			const body = actionBody(input);
			if (review) pending = { body, fields: Object.entries(input) };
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
	<div class="grid gap-2">
		<p class="type-meta">
			{#if effect === 'read'}Read only
			{:else if effect === 'write'}Changes data
			{:else if effect === 'delete'}Deletes data. Review the target before continuing.
			{:else if effect === 'send'}Sends outside this app. You’ll review the details first.
			{:else}Effect unspecified. Check the description before running.{/if}
		</p>
		<Button variant={effect === 'delete' ? 'danger' : 'primary'} {disabled} onclick={submit}>
			{review?.label ?? options?.title ?? 'Run ' + address}
		</Button>
	</div>
</div>

<Dialog label={review?.label ?? 'Review action'} bind:open={() => !!pending, open => { if (!open) pending = undefined; }}>
	{#if pending && review}
		<div class="grid min-w-0 gap-5 p-5">
			<div>
				<h2 class="type-heading">{options?.title ?? review.label}</h2>
				<p class="type-meta">{address}</p>
				{#if options?.detail}<p class="type-meta">{options.detail}</p>{/if}
			</div>
			{#if !effect || !pending.fields.length}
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
			<p class="type-meta">{review.warning}</p>
			<div class="flex flex-wrap justify-end gap-2">
				<Button onclick={() => pending = undefined}>Cancel</Button>
				<Button variant={effect === 'delete' ? 'danger' : 'primary'} {disabled} onclick={confirm}>
					{review.confirm}
				</Button>
			</div>
		</div>
	{/if}
</Dialog>
