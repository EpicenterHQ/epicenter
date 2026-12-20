<script lang="ts">
	import { Button, Checkbox, Disclosure, Field, RadioGroup, Select, Switch } from '@epicenter/ui';
	const schedules = [
		{ value: '', label: 'System default' },
		{ value: 'fri', label: 'Fridays' },
		{ value: 'off', label: 'Never' },
	];
	const formats = ['Summary', 'Full text'];
	const defaults = { schedule: '', urgent: true, replies: false, format: 'Summary' };
	let saved = $state({ ...defaults });
	let draft = $state({ ...defaults });
	const dirty = $derived(
		Object.entries(draft).some(([k, v]) => saved[k as keyof typeof saved] !== v),
	);
</script>

<div class="grid gap-5">
	<Field label="Weekly digest" layout="inline">
		<Select options={schedules} bind:value={draft.schedule} />
	</Field>
	<Field
		label="Urgent messages"
		layout="inline"
		hint="Send these immediately, even outside the digest."
	>
		<Switch bind:checked={draft.urgent} />
	</Field>
	<Disclosure summary="Digest contents">
		<Field label="Include replies" layout="inline"><Checkbox bind:checked={draft.replies} /></Field>
		<Field label="Format">
			<RadioGroup.Root bind:value={draft.format}>
				{#each formats as format (format)}
					<label><RadioGroup.Item value={format} /> {format}</label>
				{/each}
			</RadioGroup.Root>
		</Field>
	</Disclosure>
	<div class="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
		<span class="type-meta me-auto" role="status">
			{dirty ? 'Unsaved changes' : 'Saved locally'}
		</span>
		<Button variant="outline" disabled={!dirty} onclick={() => (draft = { ...saved })}>
			Reset
		</Button>
		<Button disabled={!dirty} onclick={() => (saved = { ...draft })}>Save</Button>
	</div>
</div>
