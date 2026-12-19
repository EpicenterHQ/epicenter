<!--
	Settings' General section: login and updates.
	The system remembers it, so the switch asks and changes it there.
-->
<script lang="ts">
	import { commands } from '#lib/bindings.gen.ts';
	import { Button, Switch, confirm } from '@epicenter/ui';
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

	let progress = $state('');

	async function checkForUpdates() {
		progress = 'Checking…';
		try {
			const check = await commands.update(null);
			if (check.error !== null) return toast.error('Could not check for updates', { description: check.error });
			if (!check.data) return toast.success('Whispering is up to date');
			const yes = await confirm({
				title: `Install Whispering ${check.data}?`,
				description: 'Finish your recordings and save your edits first. Whispering may close during installation.',
				confirm: 'Download and install',
			});
			if (!yes) return;
			progress = 'Installing…';
			const installed = await commands.update(check.data);
			if (installed.error !== null) return toast.error('Could not install the update', { description: installed.error });
			if (!installed.data) return toast.info('That update is no longer available');
			toast.success(`Quit and reopen Whispering to use ${installed.data}`);
		} finally {
			progress = '';
		}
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
	<SettingsRow label="Updates" description="Whispering checks only when you ask." for="updates">
		<Button variant="secondary" id="updates" disabled={!!progress} onclick={checkForUpdates}>
			{progress || 'Check for updates'}
		</Button>
	</SettingsRow>
</SettingsSection>
