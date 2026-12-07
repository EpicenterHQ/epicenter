<!--
	Settings' General section: whether the system opens Whispering at login.
	The system remembers it, so the switch asks and changes it there.
-->
<script lang="ts">
	import { Switch } from '#lib/components/ui/switch/index.ts';
	import { createQuery } from '@tanstack/svelte-query';
	import { toast } from 'svelte-sonner';
	import { runMutation } from 'wellcrafted/query';
	import { autostartMutations, autostartQueries, queryClient } from '#lib/queries.ts';
	import SettingsRow from './SettingsRow.svelte';
	import SettingsSection from './SettingsSection.svelte';

	const startsAtLogin = createQuery(() => autostartQueries.enabled());

	async function setAutostart(on: boolean) {
		const changed = await runMutation(queryClient, autostartMutations.set, { on });
		if (changed.error)
			toast.error('Could not change it', { description: changed.error.message });
	}
</script>

<SettingsSection description="The shortcut works only while Whispering is open.">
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
