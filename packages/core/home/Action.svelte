<script lang="ts">
	import { Button, Dialog } from '@epicenter/ui';
	import { untrack } from 'svelte';

	import { actionBody } from '../src/blob.js';
	import ActionField from './ActionField.svelte';
	import type { ConsoleAction } from './discovery.js';
	import { createFields, readFields } from './model.js';

	let {
		action,
		disabled,
		run,
	}: {
		action: ConsoleAction;
		disabled: boolean;
		run: (body: string | FormData) => void;
	} = $props();

	// The parent keys this form by its full action address.
	let fields = $state(untrack(() => createFields(action.input)));
	let problem = $state('');
	const confirmation = $derived(action.confirm);
	let pending = $state.raw<{
		body: string | FormData;
		fields: [string, unknown][];
	}>();

	function submit() {
		if (disabled || pending) return;
		problem = '';
		try {
			const input = readFields(fields);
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
		return JSON.stringify(
			value,
			(_, item) =>
				item instanceof File
					? { file: item.name, bytes: item.size, type: item.type }
					: item,
			2,
		);
	}
</script>

<p class="mb-5 text-sm whitespace-pre-wrap">{action.description}</p>
<div class="bg-card grid gap-5 rounded-2xl p-5">
	{#each fields as _, i}
		<ActionField bind:field={fields[i]!} />
	{:else}
		<p class="type-meta">This action takes no input.</p>
	{/each}
	{#if problem}<p role="alert">{problem}</p>{/if}
	<div class="grid gap-2">
		{#if action.readOnly}<p class="type-meta">Read only</p>{/if}
		<Button
			variant={confirmation?.danger ? 'destructive' : 'default'}
			{disabled}
			onclick={submit}
		>
			{confirmation ? 'Review' : action.title}
		</Button>
	</div>
</div>

<Dialog.Root
	bind:open={
		() => !!pending,
		(open) => {
			if (!open) pending = undefined;
		}
	}
>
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
								<dd class="[overflow-wrap:anywhere] whitespace-pre-wrap">
									{preview(value)}
								</dd>
							</div>
						{/each}
					</dl>
				{/if}
				{#if confirmation.warning}<p class="text-sm">
						{confirmation.warning}
					</p>{/if}
				<div class="flex flex-wrap justify-end gap-2">
					<Dialog.Close variant="outline">Cancel</Dialog.Close>
					<Button
						variant={confirmation.danger ? 'destructive' : 'default'}
						{disabled}
						onclick={confirm}
					>
						{confirmation.label}
					</Button>
				</div>
			</div>
		{/if}
	</Dialog.Content>
</Dialog.Root>
