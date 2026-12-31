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

<Field.Group>
	<Field.Field orientation="horizontal">
		<Field.Label for="schedule">Weekly digest</Field.Label>
		<SimpleSelect
			id="schedule"
			options={schedules}
			bind:value={draft.schedule}
		/>
	</Field.Field>
	<Field.Field orientation="horizontal">
		<Field.Label for="zone">Time zone</Field.Label>
		<Select.Root type="single" items={zones} bind:value={draft.zone}>
			<Select.Trigger id="zone"><Select.Value /></Select.Trigger>
			<Select.Content>
				{#each zones as zone (zone.value)}
					<Select.Item value={zone.value} label={zone.label}>
						{zone.label} <span class="type-meta">{zone.detail}</span>
					</Select.Item>
				{/each}
			</Select.Content>
		</Select.Root>
	</Field.Field>
	<Field.Field orientation="horizontal">
		<Field.Content>
			<Field.Label for="urgent">Urgent messages</Field.Label>
			<Field.Description id="urgent-help">
				Send these immediately, even outside the digest.
			</Field.Description>
		</Field.Content>
		<Switch
			id="urgent"
			aria-describedby="urgent-help"
			bind:checked={draft.urgent}
		/>
	</Field.Field>
	<Disclosure summary="Digest contents">
		<Field.Field orientation="horizontal">
			<Field.Label for="replies">Include replies</Field.Label>
			<Checkbox id="replies" bind:checked={draft.replies} />
		</Field.Field>
		<Field.Set>
			<Field.Legend variant="label" id="format-label">Format</Field.Legend>
			<RadioGroup.Root aria-labelledby="format-label" bind:value={draft.format}>
				{#each formats as format (format)}
					<label><RadioGroup.Item value={format} /> {format}</label>
				{/each}
			</RadioGroup.Root>
		</Field.Set>
	</Disclosure>
	<div class="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
		<span class="type-meta me-auto" role="status">
			{dirty ? 'Unsaved changes' : 'Saved locally'}
		</span>
		<Button
			variant="outline"
			command={{
				label: 'Reset',
				disabled: !dirty,
				run: () => (draft = { ...saved }),
			}}
		/>
		<Button
			command={{
				label: 'Save',
				disabled: !dirty,
				run: () => (saved = { ...draft }),
			}}
		/>
	</div>
</Field.Group>
