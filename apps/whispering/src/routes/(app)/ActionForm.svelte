<script lang="ts">
	import { Button } from '@epicenter/ui/button';
	import * as Dialog from '@epicenter/ui/dialog';
	import { Input } from '@epicenter/ui/input';
	import { Label } from '@epicenter/ui/label';
	import * as Select from '@epicenter/ui/select';
	import { Switch } from '@epicenter/ui/switch';
	import CheckIcon from '@lucide/svelte/icons/check';
	import { SvelteMap } from 'svelte/reactivity';
	import type { Listed } from '#lib/run.ts';

	type Literal = string | number | boolean;
	type Value = Literal | null;
	type FieldSchema = {
		anyOf?: FieldSchema[];
		const?: unknown;
		type?: string;
		description?: string;
		minimum?: number;
		maximum?: number;
	};

	let {
		input,
		running = false,
		onsubmit,
	}: {
		input: Listed['input'];
		/** The action is running with what this form sent: it cannot be sent again yet. */
		running?: boolean;
		onsubmit: (values: Record<string, Value>) => void;
	} = $props();

	function variants(schema: FieldSchema): FieldSchema[] {
		return schema.anyOf?.flatMap(variants) ?? [schema];
	}

	function choicesOf(schemas: FieldSchema[]) {
		const choices = schemas.map((schema) => schema.const);
		if (
			choices.length === 0 ||
			!choices.every(
				(value): value is Literal =>
					typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean',
			)
		)
			return undefined;
		return choices.map((value) => ({
			id: JSON.stringify(value),
			value,
			label: value === '' ? 'Empty string' : String(value),
		}));
	}

	const formId = $props.id();
	const fields = $derived(
		Object.entries(input.properties).map(([key, field], index) => {
			const schema = field as FieldSchema;
			const options = variants(schema);
			const nonNull = options.filter((option) => option.type !== 'null' && option.const !== null);
			const control = nonNull.length === 1 ? nonNull[0] : undefined;
			return {
				key,
				id: `${formId}-${index}`,
				required: input.required.includes(key),
				description: schema.description,
				nullable: nonNull.length !== options.length,
				choices: choicesOf(nonNull),
				type: control?.type,
				minimum: control?.minimum,
				maximum: control?.maximum,
			};
		}),
	);
	const modes = new SvelteMap<string, 'value' | 'null'>();
	const selections = new SvelteMap<string, string>();

	function submit(event: SubmitEvent & { currentTarget: HTMLFormElement }) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const entries: [string, Value][] = [];
		for (const field of fields) {
			const { key, required, type, choices } = field;
			const mode = modes.get(key);
			if (!required && mode === undefined) continue;
			if (mode === 'null') entries.push([key, null]);
			else if (choices) {
				const selection = choices.find((item) => item.id === form.get(key));
				if (selection === undefined) return;
				entries.push([key, selection.value]);
			} else if (type === 'boolean') entries.push([key, form.has(key)]);
			else {
				const text = form.get(key);
				if (typeof text !== 'string') return;
				entries.push([key, type === 'number' || type === 'integer' ? Number(text) : text]);
			}
		}
		onsubmit(Object.fromEntries(entries));
	}
</script>

<form class="flex min-h-0 flex-col gap-4" onsubmit={submit}>
	<div class="min-h-0 space-y-4 overflow-y-auto p-1">
		{#each fields as { key, id, required, description, nullable, choices, type, minimum, maximum } (key)}
			{@const mode = modes.get(key)}
			{@const included = required || mode !== undefined}
			{@const disabled = !included || mode === 'null'}
			{@const describedBy = description ? `${id}-help` : undefined}
			{@const choice = selections.get(key)}
			<div class="grid gap-2">
				<div class="flex items-center justify-between gap-2">
					<Label for={id} class="min-w-0 break-all">
						{key}
						{#if required}<span class="text-muted-foreground text-xs">Required</span>{/if}
					</Label>
					{#if !required}
						<Button
							size="xs"
							variant={included ? 'secondary' : 'outline'}
							aria-label="Change {key}"
							aria-pressed={included}
							onclick={() => included ? modes.delete(key) : modes.set(key, 'value')}
						>
							{#if included}<CheckIcon />{/if}
							Change
						</Button>
					{/if}
				</div>
				{#if description}
					<p id={describedBy} class="text-muted-foreground text-xs">{description}</p>
				{/if}
				{#if choices}
					<Select.Root
						type="single"
						name={key}
						value={choice}
						required
						{disabled}
						onValueChange={(value) => selections.set(key, value)}
					>
						<Select.Trigger {id} aria-describedby={describedBy}>
							{choices.find((item) => item.id === choice)?.label ?? 'Choose a value'}
						</Select.Trigger>
						<Select.Content>
							<Select.Group>
								{#each choices as item (item.id)}
									<Select.Item value={item.id} label={item.label}>{item.label}</Select.Item>
								{/each}
							</Select.Group>
						</Select.Content>
					</Select.Root>
				{:else if type === 'boolean'}
					<Switch {id} name={key} aria-describedby={describedBy} {disabled} />
				{:else if type === 'number' || type === 'integer'}
					<Input
						{id}
						name={key}
						type="number"
						min={minimum}
						max={maximum}
						step={type === 'integer' ? 1 : 'any'}
						aria-describedby={describedBy}
						{disabled}
						required
					/>
				{:else if type === 'string'}
					<Input {id} name={key} aria-describedby={describedBy} {disabled} required={required} />
				{/if}
				{#if nullable}
					<div class="flex items-center gap-2">
						<Switch
							id="{id}-null"
							aria-label="Leave {key} empty"
							size="sm"
							disabled={!included}
							checked={mode === 'null'}
							onCheckedChange={(checked) => modes.set(key, checked ? 'null' : 'value')}
						/>
						<Label for="{id}-null" class="text-xs">Leave empty</Label>
					</div>
				{/if}
			</div>
		{/each}
	</div>
	<Dialog.Footer>
		<Button type="submit" disabled={running}>{running ? 'Running…' : 'Run action'}</Button>
	</Dialog.Footer>
</form>
