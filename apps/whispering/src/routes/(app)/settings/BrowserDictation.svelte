<script lang="ts">
	import { Field, Input } from '@epicenter/ui';

	import { browserEndpoint } from '#lib/browser-endpoint.svelte.ts';
	import { destination } from '#lib/browser-preferences.ts';

	import SettingsSection from './SettingsSection.svelte';

	const id = $props.id();
	const url = $derived(destination(browserEndpoint.url));
	const invalid = $derived(!!browserEndpoint.url.trim() && !url);
</script>

<SettingsSection>
	<Field.Field class="px-4 py-3.5" data-invalid={invalid}>
		<Field.Label for="{id}-endpoint">Transcription URL (optional)</Field.Label>
		<Input
			id="{id}-endpoint"
			type="url"
			autocomplete="off"
			spellcheck="false"
			placeholder="http://localhost:8000/v1/audio/transcriptions"
			aria-invalid={invalid}
			aria-describedby={invalid ? `${id}-help ${id}-error` : `${id}-help`}
			bind:value={browserEndpoint.url}
		/>
		<Field.Description id="{id}-help">
			Use an OpenAI-compatible server that accepts whisper-1 without an API key.
			The server detects the language. Reloading clears the URL.
			{#if url}
				After you confirm, Whispering sends audio and saved spellings to
				<bdi class="wrap-anywhere">{url}</bdi>
			{:else}
				Whispering asks before sending audio and saved spellings.
			{/if}
		</Field.Description>
		{#if invalid}
			<Field.Error id="{id}-error">
				Enter a full HTTPS URL without credentials or a fragment. HTTP works on
				localhost.
			</Field.Error>
		{/if}
	</Field.Field>
</SettingsSection>
