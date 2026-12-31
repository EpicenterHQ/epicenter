<!--
	Settings' General section: login and updates.
	The system remembers it, so the switch asks and changes it there.
-->
<script lang="ts">
	import { Button, confirm, Switch } from '@epicenter/ui';
	import { createQuery } from '@tanstack/svelte-query';
	import { toast } from 'svelte-sonner';
	import { mutation, query, runMutation } from 'wellcrafted/query';

	import { commands } from '#lib/bindings.gen.ts';
	import { app, queryClient } from '#lib/queries.ts';

	import SettingsRow from './SettingsRow.svelte';
	import SettingsSection from './SettingsSection.svelte';

	const startsAtLogin = createQuery(() => query(app.autostart.enabled));

	async function setAutostart(on: boolean) {
		const { error: autostartError } = await runMutation(
			queryClient,
			mutation(app.autostart.set),
			{ on },
		);
		if (autostartError !== null)
			toast.error('Could not change it', {
				description: autostartError.message,
			});
	}

	let progress = $state('');

	async function checkForUpdates() {
		progress = 'Checking…';
		try {
			const { data: available, error: checkError } =
				await commands.update(null);
			if (checkError !== null)
				return toast.error('Could not check for updates', {
					description: checkError,
				});
			if (!available) return toast.success('Whispering is up to date');
			const yes = await confirm({
				title: `Install Whispering ${available}?`,
				description:
					'Finish your recordings and save your edits first. Whispering may close during installation.',
				confirm: 'Download and install',
			});
			if (!yes) return;
			progress = 'Installing…';
			const { data: installed, error: installError } =
				await commands.update(available);
			if (installError !== null)
				return toast.error('Could not install the update', {
					description: installError,
				});
			if (!installed) return toast.info('That update is no longer available');
			toast.success(`Quit and reopen Whispering to use ${installed}`);
		} finally {
			progress = '';
		}
	}
</script>

<SettingsSection
	description="The shortcut works only while Whispering is open."
>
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
	<SettingsRow
		label="Updates"
		description="Whispering checks only when you ask."
		for="updates"
	>
		<Button
			variant="outline"
			id="updates"
			command={{
				label: progress || 'Check for updates',
				disabled: !!progress,
				run: checkForUpdates,
			}}
		/>
	</SettingsRow>
</SettingsSection>
