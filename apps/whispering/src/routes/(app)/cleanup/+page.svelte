<!--
	Clean up: everything about it on one page. Whether a chat model cleans
	up each recording; what it is told; the dictionary; and last, since it is set
	once, the chat model, its server and its key.

	The instruction text is the only setting. The checkboxes and the style
	are read from the text in the box and edit it one line at a time
	(`cleanup-instruction.ts`); a tick writes `cleanup.md` at once, and
	typing a moment after it stops (`TextFileEditor`). Cleanup's server is the transcription server unless
	another address is given, and a different server keeps its own key.

	With no model saved there is nothing to turn on and no one to instruct,
	so the model form comes first and the dictionary stays: it applies to
	every transcript, with or without cleanup.
-->
<script lang="ts">
	import {
		Button,
		Checkbox,
		Field,
		Input,
		RadioGroup,
		Switch,
	} from '@epicenter/ui';
	import { createQuery } from '@tanstack/svelte-query';
	import { toast } from 'svelte-sonner';
	import { mutation, query, runMutation } from 'wellcrafted/query';

	import { DEFAULT_CLEANUP_PROMPT } from '#lib/bindings.gen.ts';
	import {
		chooseStyle,
		hasLine,
		setLine,
		STYLES,
		SWITCHES,
	} from '#lib/cleanup-instruction.ts';
	import { toastOnError } from '#lib/feedback.ts';
	import { app, queryClient } from '#lib/queries.ts';
	import { originOf } from '#lib/transcription-server.ts';

	import Page from '../Page.svelte';
	import SettingsRow from '../settings/SettingsRow.svelte';
	import SettingsSection from '../settings/SettingsSection.svelte';
	import HomeDictionary from './HomeDictionary.svelte';
	import TextFileEditor from './TextFileEditor.svelte';

	const settings = createQuery(() => query(app.settings.read));

	/** The saved cleanup model; only with one is there something to turn on or instruct. */
	const saved = $derived(settings.data?.['cleanup.model']);
	/** The host cleanup asks: its own server's, or the transcription server's. */
	const host = $derived.by(() => {
		const origin = originOf(
			settings.data?.['cleanup.baseUrl'] ||
				settings.data?.['transcription.server.baseUrl'] ||
				'',
		);
		return origin && new URL(origin).host;
	});

	let model = $state(settings.data?.['cleanup.model'] ?? '');
	let baseUrl = $state(settings.data?.['cleanup.baseUrl'] ?? '');
	let key = $state('');
	let triedToSave = $state(false);

	const cleanupOrigin = $derived(
		baseUrl.trim() ? originOf(baseUrl) : undefined,
	);
	/**
	 * The cleanup server's origin when it is not the transcription server's,
	 * whose key the transcription form keeps: only then does this form ask for a key.
	 */
	const otherOrigin = $derived(
		cleanupOrigin &&
			cleanupOrigin !==
				originOf(settings.data?.['transcription.server.baseUrl'] ?? '')
			? cleanupOrigin
			: undefined,
	);
	const urlError = $derived(
		triedToSave && baseUrl.trim() && !cleanupOrigin
			? 'Enter an address that starts with http:// or https://, or leave it blank.'
			: undefined,
	);
	const modelError = $derived(
		triedToSave && !model.trim()
			? 'Enter the chat model that cleans up.'
			: undefined,
	);

	async function saveModel(event: SubmitEvent) {
		event.preventDefault();
		triedToSave = true;
		if (urlError || modelError) return;
		if (otherOrigin && key.trim()) {
			const { error: keyError } = await runMutation(
				queryClient,
				mutation(app.keys.set),
				{
					baseUrl: baseUrl.trim(),
					key: key.trim(),
				},
			);
			if (keyError !== null)
				return toastOnError(keyError, 'Could not save the API key');
			key = '';
		}
		// Saving a model for the first time turns cleanup on; after that it stays on or off as it was.
		const first = !saved;
		const { error: saveError } = await runMutation(
			queryClient,
			mutation(app.settings.update),
			{
				'cleanup.model': model.trim(),
				'cleanup.baseUrl': baseUrl.trim(),
				...(first ? { 'cleanup.enabled': true } : {}),
			},
		);
		if (saveError !== null)
			return toastOnError(saveError, 'Could not save cleanup');
		toast.success(first ? 'Cleanup is on' : 'Cleanup saved');
	}
</script>

<svelte:head><title>Clean up · Whispering</title></svelte:head>

{#snippet modelForm()}
	<form class="flex flex-col gap-3" onsubmit={saveModel} novalidate>
		<SettingsSection
			title="Chat model"
			description="The model that cleans up, on any server that speaks the OpenAI chat API. It can be a different provider from the one that transcribes."
		>
			<SettingsRow label="Model" for="cleanup-model" error={modelError}>
				<Input
					id="cleanup-model"
					class="w-64 max-w-full"
					placeholder="llama-3.3-70b-versatile"
					autocomplete="off"
					spellcheck="false"
					aria-invalid={modelError ? true : undefined}
					bind:value={model}
				/>
			</SettingsRow>
			<SettingsRow
				label="Server URL"
				description="Leave blank to use the transcription server and its key."
				for="cleanup-url"
				error={urlError}
			>
				<Input
					id="cleanup-url"
					type="url"
					class="w-64 max-w-full"
					placeholder="The transcription server"
					autocomplete="off"
					spellcheck="false"
					aria-invalid={urlError ? true : undefined}
					bind:value={baseUrl}
				/>
			</SettingsRow>
			{#if otherOrigin}
				<SettingsRow
					label="API key"
					description="Kept in the macOS Keychain for this server."
					for="cleanup-key"
				>
					<Input
						id="cleanup-key"
						type="password"
						class="w-64 max-w-full"
						autocomplete="off"
						placeholder="Blank keeps the saved key"
						bind:value={key}
					/>
				</SettingsRow>
			{/if}
		</SettingsSection>
		<Button variant="outline" type="submit" class="self-start">
			{saved ? 'Save model' : 'Turn on cleanup'}
		</Button>
	</form>
{/snippet}

<Page
	title="Clean up"
	description="A chat model fixes each recording before you get it. It is skipped for fewer than four words and when it takes too long; you can always copy the original."
>
	{#if settings.data}
		{#if saved}
			<div class="card overflow-hidden">
				<SettingsRow
					label="Clean up each recording"
					description="{saved}{host
						? ` at ${host}`
						: ', with no server to ask: give it one below'}"
					for="cleanup-on"
				>
					<Switch
						id="cleanup-on"
						checked={settings.data['cleanup.enabled']}
						onCheckedChange={async (on) => {
							const { error: toggleError } = await runMutation(
								queryClient,
								mutation(app.settings.update),
								{
									'cleanup.enabled': on,
								},
							);
							toastOnError(toggleError, 'Could not change cleanup');
						}}
					/>
				</SettingsRow>
			</div>

			<TextFileEditor
				path="cleanup.md"
				legend="Instruction"
				fallback={DEFAULT_CLEANUP_PROMPT}
				rows={10}
			>
				What the cleanup model is told, and the only thing saved, in cleanup.md.
				A box is ticked when its sentence is a line of the text: ticking adds
				that line, unticking removes it, and your own lines stay.
				{#snippet controls(text, replace)}
					<fieldset>
						<legend class="sr-only">What cleanup does</legend>
						{#each SWITCHES as item (item.sentence)}
							<Field layout="inline" label={item.label}>
								<Checkbox
									checked={hasLine(text, item.sentence)}
									onCheckedChange={(checked) =>
										replace(setLine(text, item.sentence, checked))}
								/>
							</Field>
						{/each}
					</fieldset>
					<div class="flex flex-wrap items-center gap-x-4">
						<span id="cleanup-style" class="font-medium">Style</span>
						<RadioGroup.Root
							class="flex flex-wrap"
							aria-labelledby="cleanup-style"
							name="cleanup-style"
							value={STYLES.find((style) => hasLine(text, style.sentence))
								?.sentence ?? ''}
							onValueChange={(sentence) => replace(chooseStyle(text, sentence))}
						>
							{#each STYLES as style (style.sentence)}
								<label
									><RadioGroup.Item value={style.sentence} />
									{style.label}</label
								>
							{/each}
						</RadioGroup.Root>
					</div>
				{/snippet}
			</TextFileEditor>
		{:else}
			{@render modelForm()}
		{/if}

		<TextFileEditor
			path="dictionary.txt"
			legend="Dictionary on this device"
			rows={6}
			placeholder={'Epicenter\nwhisper ring -> Whispering\num ->'}
		>
			One entry per line. A spelling like <code>Epicenter</code> helps speech
			recognition. Use <code>whisper ring -> Whispering</code> to correct text
			or <code>um -></code> to remove a phrase. Arrow rules run on this device after
			optional cleanup.
		</TextFileEditor>

		<HomeDictionary />
		{#if saved}{@render modelForm()}{/if}
	{/if}
</Page>
