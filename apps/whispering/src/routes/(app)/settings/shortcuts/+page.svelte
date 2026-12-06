<!--
	Settings · Shortcuts. The keys that record from any app: one starts and
	stops a take and one records while held. Escape cancels a take while it
	records. Pressing new keys changes and saves a shortcut. The row shows
	when another app holds it.
	The last setting controls whether the system opens Whispering at login.
-->
<script lang="ts">
	import { toastOnError } from '#lib/components/ui/toast-on-error/index.ts';
	import { createQuery } from '@tanstack/svelte-query';
	import { toast } from 'svelte-sonner';
	import { runMutation } from 'wellcrafted/query';
	import type { Settings } from '#lib/bindings.gen.ts';
	import { Switch } from '#lib/components/ui/switch/index.ts';
	import {
		autostartMutations,
		autostartQueries,
		queryClient,
		settingsMutations,
		settingsQueries,
		shortcutsQueries,
	} from '#lib/queries.ts';
	import SettingsRow from '../SettingsRow.svelte';
	import SettingsSection from '../SettingsSection.svelte';
	import ShortcutInput from './ShortcutInput.svelte';

	const settings = createQuery(() => settingsQueries.read());
	/** Why Rust holds no keys for a shortcut: another app has them, or both are set the same. */
	const unheld = createQuery(() => shortcutsQueries.problems());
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
	description="These work from any app, while Whispering is open. Press one to change it."
>
	<SettingsRow
		label="Start and stop"
		description="Press once to start a take, and again to finish it."
		for="shortcut-toggle"
		error={unheld.data?.toggle}
	>
		<ShortcutInput
			id="shortcut-toggle"
			keys={settings.data?.['shortcut.toggle'] ?? ''}
			onchange={(keys) => save({ 'shortcut.toggle': keys })}
		/>
	</SettingsRow>
	<SettingsRow
		label="Hold to talk"
		description="Records while the keys are held, and finishes when you let go."
		for="shortcut-hold"
		error={unheld.data?.hold}
	>
		<ShortcutInput
			id="shortcut-hold"
			keys={settings.data?.['shortcut.hold'] ?? ''}
			removable
			onchange={(keys) => save({ 'shortcut.hold': keys })}
		/>
	</SettingsRow>
	<SettingsRow
		label="Escape cancels a take"
		description="While a take records, Escape throws it away from any app. The rest of the time Escape is left alone."
		for="escape-cancels"
	>
		<Switch
			id="escape-cancels"
			checked={settings.data?.['shortcut.escapeCancels'] !== false}
			onCheckedChange={(on) => save({ 'shortcut.escapeCancels': on })}
		/>
	</SettingsRow>
</SettingsSection>

<SettingsSection title="Startup" description="The shortcuts work only while Whispering is open.">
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
