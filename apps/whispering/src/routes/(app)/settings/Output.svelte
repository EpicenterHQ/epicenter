<!--
	Settings' Output section. Where a finished recording's text goes, and what
	Whispering does around a recording. The text always reaches the clipboard, which needs no
	permission. Paste at the cursor also presses the paste keys in the app in
	front; on a Mac that needs the Accessibility permission, and until it is
	granted the row says so and offers the place to grant it.
-->
<script lang="ts">
	import { Button, Switch } from '@epicenter/ui';
	import { createQuery } from '@tanstack/svelte-query';
	import { mutation, query, runMutation } from 'wellcrafted/query';

	import { commands, type Settings } from '#lib/bindings.gen.ts';
	import { getDictation } from '#lib/dictation-view.ts';
	import { toastOnError } from '#lib/feedback.ts';
	import { app, queryClient } from '#lib/queries.ts';

	import SettingsRow from './SettingsRow.svelte';
	import SettingsSection from './SettingsSection.svelte';

	const dictation = getDictation();
	const settings = createQuery(() => query(app.settings.read));
	const pasting = $derived(settings.data?.['output.paste'] === true);
	/** Rust asks macOS whether a paste can land, and says so as a need. */
	const blocked = $derived(
		dictation.needs().some((need) => need.need === 'accessibility'),
	);

	async function save(change: Partial<Settings>) {
		const { error: saveError } = await runMutation(
			queryClient,
			mutation(app.settings.update),
			change,
		);
		toastOnError(saveError, 'Could not save the setting');
	}
</script>

<SettingsSection
	title="When a recording is ready"
	level={3}
	description="Dictating from the app or a shortcut copies the text to the clipboard."
>
	<SettingsRow
		label="Paste it where I am typing"
		description="Presses the paste keys in the app in front."
		for="to-cursor"
		error={blocked
			? 'macOS has not allowed Whispering to paste yet. Until it does, the text stays on the clipboard.'
			: undefined}
	>
		{#if blocked}
			<Button
				variant="outline"
				command={{
					label: 'Allow in System Settings',
					run: () => void commands.pasteAsk(),
				}}
			/>
		{/if}
		<Switch
			id="to-cursor"
			checked={pasting}
			onCheckedChange={(on) => save({ 'output.paste': on })}
		/>
	</SettingsRow>
</SettingsSection>

<SettingsSection title="While recording" level={3}>
	<SettingsRow
		label="Pause music and video"
		description="Resumes after recording, and only if something was playing."
		for="pause-media"
	>
		<Switch
			id="pause-media"
			checked={settings.data?.['output.pauseMedia'] === true}
			onCheckedChange={(on) => save({ 'output.pauseMedia': on })}
		/>
	</SettingsRow>
	<SettingsRow
		label="Play start and stop sounds"
		description="A short note as recording starts and as it ends."
		for="sounds"
	>
		<Switch
			id="sounds"
			checked={settings.data?.['output.sounds'] === true}
			onCheckedChange={(on) => save({ 'output.sounds': on })}
		/>
	</SettingsRow>
</SettingsSection>
