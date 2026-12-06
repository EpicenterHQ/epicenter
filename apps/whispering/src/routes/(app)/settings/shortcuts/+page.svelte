<!--
	Settings · Shortcuts. The keys that start and stop a take from any app.
	Escape cancels a take while it records, and has no setting. Pressing new
	keys changes and saves the shortcut. The row shows when another app
	holds it.
	The last setting controls whether the system opens Whispering at login.
-->
<script lang="ts">
	import { toastOnError } from '#lib/components/ui/toast-on-error/index.ts';
	import { createQuery } from '@tanstack/svelte-query';
	import { toast } from 'svelte-sonner';
	import { runMutation } from 'wellcrafted/query';
	import type { Settings } from '#lib/bindings.gen.ts';
	import { getDictation } from '#lib/dictation-view.ts';
	import { Switch } from '#lib/components/ui/switch/index.ts';
	import {
		autostartMutations,
		autostartQueries,
		queryClient,
		settingsMutations,
		settingsQueries,
	} from '#lib/queries.ts';
	import SettingsRow from '../SettingsRow.svelte';
	import SettingsSection from '../SettingsSection.svelte';
	import ShortcutInput from './ShortcutInput.svelte';

	const dictation = getDictation();
	const settings = createQuery(() => settingsQueries.read());
	/** Why Rust holds no keys for the shortcut, when it holds none: another app has them, say. */
	const unheld = $derived(
		dictation.needs().find((need) => need.need === 'shortcut')?.reason,
	);
	const startsAtLogin = createQuery(() => autostartQueries.enabled());

	async function setAutostart(on: boolean) {
		const changed = await runMutation(queryClient, autostartMutations.set, { on });
		if (changed.error)
			toast.error('Could not change it', { description: changed.error.message });
	}

	async function save(change: Partial<Settings>) {
		const saved = await runMutation(queryClient, settingsMutations.update, change);
		if (saved.error) toastOnError(saved, 'Could not save the shortcut');
	}
</script>

<svelte:head><title>Shortcuts · Whispering</title></svelte:head>

<SettingsSection
	title="Shortcuts"
	description="This works from any app, while Whispering is open. Press it to change it."
>
	<SettingsRow
		label="Start and stop"
		description="Press once to start a take, and again to finish it. Escape cancels a take while it records."
		for="shortcut-toggle"
		error={unheld}
	>
		<ShortcutInput
			id="shortcut-toggle"
			keys={settings.data?.['shortcut.toggle'] ?? ''}
			onchange={(keys) => save({ 'shortcut.toggle': keys })}
		/>
	</SettingsRow>
</SettingsSection>

<SettingsSection title="Startup" description="The shortcut works only while Whispering is open.">
	<SettingsRow
		label="Open Whispering when I log in"
		description="It starts with its window closed. Click it in the Dock to see it."
		for="autostart"
	>
		<Switch
			id="autostart"
			checked={startsAtLogin.data === true}
			onCheckedChange={(on) => setAutostart(on)}
		/>
	</SettingsRow>
</SettingsSection>
