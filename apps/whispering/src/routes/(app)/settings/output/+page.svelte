<!--
	Settings · Output. Where a finished take's text goes, and what Whispering
	does around a take. The text always reaches the clipboard, which needs no
	permission. Paste at the cursor also presses the paste keys in the app in
	front; on a Mac that needs the Accessibility permission, and until it is
	granted the row says so and offers the place to grant it.
-->
<script lang="ts">
	import { Button } from '@epicenter/ui/button';
	import { Switch } from '@epicenter/ui/switch';
	import { toastOnError } from '@epicenter/ui/toast-on-error';
	import { createQuery } from '@tanstack/svelte-query';
	import { runMutation } from 'wellcrafted/query';
	import type { Settings } from '#lib/data/settings.ts';
	import { paste } from '#lib/platform/paste.ts';
	import { pasteQueries, queryClient, settingsMutations, settingsQueries } from '#lib/queries.ts';
	import SettingsRow from '../SettingsRow.svelte';
	import SettingsSection from '../SettingsSection.svelte';

	const settings = createQuery(() => settingsQueries.read());
	const pasting = $derived(settings.data?.['output.paste'] === true);
	/** Whether macOS lets a paste land; asked again when the window comes back from System Settings. */
	const allowed = createQuery(() => ({
		...pasteQueries.allowed(),
		enabled: pasting,
		refetchOnWindowFocus: 'always' as const,
	}));
	const blocked = $derived(pasting && allowed.data === false);

	async function save(change: Partial<Settings>) {
		const saved = await runMutation(queryClient, settingsMutations.update, change);
		if (saved.error) toastOnError(saved, 'Could not save the setting');
	}
</script>

<svelte:head><title>Output · Whispering</title></svelte:head>

<SettingsSection title="When a take is ready" description="The text is always copied to the clipboard.">
	<SettingsRow
		label="Paste it where I am typing"
		description="Presses the paste keys in the app in front."
		for="to-cursor"
		error={blocked ? 'macOS has not allowed Whispering to paste yet. Until it does, the text stays on the clipboard.' : undefined}
	>
		{#if blocked}
			<Button variant="outline" size="sm" onclick={() => paste.ask()}>Allow in System Settings</Button>
		{/if}
		<Switch
			id="to-cursor"
			checked={pasting}
			onCheckedChange={(on) => save({ 'output.paste': on })}
		/>
	</SettingsRow>
</SettingsSection>

<SettingsSection title="While recording">
	<SettingsRow
		label="Pause music and video"
		description="Resumes after the take, and only if something was playing."
		for="pause-media"
	>
		<Switch
			id="pause-media"
			checked={settings.data?.['output.pauseMedia'] === true}
			onCheckedChange={(on) => save({ 'output.pauseMedia': on })}
		/>
	</SettingsRow>
	<SettingsRow
		label="Show the floating pill over other apps"
		description="A small bar with the clock, the level and Stop, while something is happening."
		for="pill"
	>
		<Switch
			id="pill"
			checked={settings.data?.['output.pill'] !== false}
			onCheckedChange={(on) => save({ 'output.pill': on })}
		/>
	</SettingsRow>
	<SettingsRow
		label="Play start and stop sounds"
		description="A short note as a take starts and as it ends."
		for="sounds"
	>
		<Switch
			id="sounds"
			checked={settings.data?.['output.sounds'] === true}
			onCheckedChange={(on) => save({ 'output.sounds': on })}
		/>
	</SettingsRow>
</SettingsSection>
