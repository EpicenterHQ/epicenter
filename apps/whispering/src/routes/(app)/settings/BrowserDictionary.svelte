<script lang="ts">
	import { Button, Field, Textarea } from '@epicenter/ui';
	import { messageOf } from 'wellcrafted/error';

	import { readDictionary, saveDictionary } from '#lib/browser-preferences.ts';

	import SettingsSection from './SettingsSection.svelte';

	const id = $props.id();
	const dictionary = readDictionary();
	let draft = $state<string>();
	let saved = $state<string>();
	let saving = $state(false);
	let failure = $state('');

	async function save() {
		if (draft === undefined || saving) return;
		const text = draft;
		saving = true;
		failure = '';
		try {
			await saveDictionary(text);
			saved = text;
		} catch (error) {
			failure = `Could not save the dictionary. ${messageOf(error)}`;
		} finally {
			saving = false;
		}
	}
</script>

<SettingsSection>
	<div class="px-4 py-3.5">
		{#await dictionary}
			<p class="type-meta" role="status">Loading dictionary…</p>
		{:then initial}
			{@const current = saved ?? initial}
			{@const changed = draft !== undefined && draft !== current}
			<Field.Field>
				<Field.Label for="{id}-dictionary">Personal dictionary</Field.Label>
				<Field.Description id="{id}-rules">
					Save one spelling per line in this browser. Corrections like
					<code>whisper ring -> Whispering</code> and deletions like
					<code>um -></code>
					stay on this device.
				</Field.Description>
				<Textarea
					id="{id}-dictionary"
					aria-describedby="{id}-rules"
					spellcheck="false"
					autocomplete="off"
					rows={4}
					placeholder={'Epicenter\nwhisper ring -> Whispering\num ->'}
					bind:value={() => draft ?? current, (value) => (draft = value)}
				/>
				<div class="flex flex-wrap items-center gap-3">
					<Button
						variant="secondary"
						command={{
							label: 'Save dictionary',
							disabled: !changed,
							pending: saving,
							run: save,
						}}
					/>
					<span class="type-meta" role="status">
						{#if changed}
							Unsaved changes
						{:else if saved !== undefined}
							Saved in this browser
						{/if}
					</span>
				</div>
				{#if failure}
					<Field.Error>{failure}</Field.Error>
				{/if}
			</Field.Field>
		{:catch error}
			<Field.Error
				>Could not read the dictionary. {messageOf(error)}</Field.Error
			>
		{/await}
	</div>
</SettingsSection>
