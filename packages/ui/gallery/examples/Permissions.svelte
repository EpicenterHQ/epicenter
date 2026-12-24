<script lang="ts">
	import {
		ExpandableSection,
		Field,
		SimpleSelect,
		Switch,
	} from '@epicenter/ui';

	const modes = [
		{ value: '', label: 'Off' },
		{ value: 'ask', label: 'Ask' },
		{ value: 'always', label: 'Always' },
	];
	let read = $state('ask');
	let draft = $state(false);
	let notify = $state(true);
	const invalid = $derived(draft && read === '');
</script>

<div class="grid gap-4">
	<ExpandableSection
		title="Mail"
		level={3}
		detail="{Number(read !== '') + Number(draft)} of 2 allowed"
		framed={false}
		open
	>
		<Field.Field orientation="horizontal">
			<Field.Content>
				<Field.Label for="example-read-email">Read email</Field.Label>
				<Field.Description id="example-read-email-hint"
					>Include attachments.</Field.Description
				>
			</Field.Content>
			<SimpleSelect
				id="example-read-email"
				aria-describedby="example-read-email-hint"
				options={modes}
				bind:value={read}
			/>
		</Field.Field>
		<Field.Field orientation="horizontal" data-invalid={invalid}>
			<Field.Content>
				<Field.Label for="example-draft-replies">Draft replies</Field.Label>
				<Field.Description id="example-draft-replies-hint"
					>Save drafts for review.</Field.Description
				>
			</Field.Content>
			<Switch
				id="example-draft-replies"
				aria-invalid={invalid || undefined}
				aria-describedby={invalid
					? 'example-draft-replies-hint example-draft-replies-error'
					: 'example-draft-replies-hint'}
				bind:checked={draft}
			/>
			{#if invalid}
				<Field.Error id="example-draft-replies-error" class="basis-full"
					>Allow reading email to prepare a reply.</Field.Error
				>
			{/if}
		</Field.Field>
	</ExpandableSection>
	<Field.Field orientation="horizontal">
		<Field.Content>
			<Field.Label for="example-notifications">Notifications</Field.Label>
			<Field.Description id="example-notifications-hint"
				>Tell me when a draft is ready.</Field.Description
			>
		</Field.Content>
		<Switch
			id="example-notifications"
			aria-describedby="example-notifications-hint"
			bind:checked={notify}
		/>
	</Field.Field>
</div>
