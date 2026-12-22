<script lang="ts">
	import {
		Button,
		Checkbox,
		Disclosure,
		Field,
		RadioGroup,
		Select,
		SimpleSelect,
		Switch,
	} from '@epicenter/ui';
	const schedules = [
		{ value: '', label: 'System default' },
		{ value: 'fri', label: 'Fridays' },
		{ value: 'off', label: 'Never' },
	];
	const zones = [
		{ value: 'local', label: 'Local', detail: 'Follow this device' },
		{ value: 'utc', label: 'UTC', detail: 'Fixed time' },
	];
	const formats = ['Summary', 'Full text'];
	const defaults = {
		schedule: '',
		zone: 'local',
		urgent: true,
		replies: false,
		format: 'Summary',
	};
	let saved = $state({ ...defaults });
	let draft = $state({ ...defaults });
	const dirty = $derived(
		Object.entries(draft).some(
			([k, v]) => saved[k as keyof typeof saved] !== v,
		),
	);
</script>

<div class="grid gap-5">
	<Field label="Weekly digest" layout="inline">
		<SimpleSelect options={schedules} bind:value={draft.schedule} />
	</Field>
	<Field label="Time zone" layout="inline">
		<Select.Root type="single" items={zones} bind:value={draft.zone}>
			<Select.Trigger><Select.Value /></Select.Trigger>
			<Select.Content>
				{#each zones as zone (zone.value)}
					<Select.Item value={zone.value} label={zone.label}>
						{zone.label} <span class="type-meta">{zone.detail}</span>
					</Select.Item>
				{/each}
			</Select.Content>
		</Select.Root>
	</Field>
	<Field
		label="Urgent messages"
		layout="inline"
		hint="Send these immediately, even outside the digest."
	>
		<Switch bind:checked={draft.urgent} />
	</Field>
	<Disclosure summary="Digest contents">
		<Field label="Include replies" layout="inline"
			><Checkbox bind:checked={draft.replies} /></Field
		>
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
		<Button
			variant="outline"
			disabled={!dirty}
			onclick={() => (draft = { ...saved })}
		>
			Reset
		</Button>
		<Button disabled={!dirty} onclick={() => (saved = { ...draft })}
			>Save</Button
		>
	</div>
</div>
