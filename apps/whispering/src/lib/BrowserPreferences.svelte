<script lang="ts">
	import { Button, Field, Input, Textarea } from '@epicenter/ui';
	import { messageOf } from 'wellcrafted/error';

	import {
		destination,
		readDictionary,
		saveDictionary,
	} from './browser-preferences';

	let { endpoint = $bindable('') }: { endpoint?: string } = $props();
	const id = $props.id();
	const url = $derived(destination(endpoint));
	const invalid = $derived(!!endpoint.trim() && !url);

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

<Field.Group class="pt-4">
	<Field.Field data-invalid={invalid}>
		<Field.Label for="{id}-endpoint">Transcription URL (optional)</Field.Label>
		<Input
			id="{id}-endpoint"
			type="url"
			autocomplete="off"
			spellcheck="false"
			placeholder="http://localhost:8000/v1/audio/transcriptions"
			aria-invalid={invalid}
			aria-describedby={invalid ? `${id}-help ${id}-error` : `${id}-help`}
			bind:value={endpoint}
		/>
		<Field.Description id="{id}-help">
			Use an OpenAI-compatible server that accepts whisper-1 without an API key.
			The server detects the language. Reloading clears the URL.
			{#if url}
				After you confirm, Whispering sends audio and saved spellings to
				<bdi>{url}</bdi>
			{:else}
				Whispering asks before sending audio and saved spellings.
			{/if}
		</Field.Description>
		{#if invalid}
			<Field.Error id="{id}-error">
				Enter a full HTTPS URL without credentials or a fragment.
				HTTP works on localhost.
			</Field.Error>
		{/if}
	</Field.Field>

	{#await dictionary}
		<p class="type-meta" role="status">Loading dictionary…</p>
	{:then initial}
		{@const current = saved ?? initial}
		{@const changed = draft !== undefined && draft !== current}
		<Field.Field>
			<Field.Label for="{id}-dictionary">Personal dictionary</Field.Label>
			<Field.Description id="{id}-rules">
				Save one spelling per line in this browser. Corrections like
				<code>whisper ring -> Whispering</code> and deletions like <code>um -></code>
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
		<Field.Error>Could not read the dictionary. {messageOf(error)}</Field.Error>
	{/await}
</Field.Group>
