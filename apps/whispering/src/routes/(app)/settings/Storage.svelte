<!--
	Settings' Storage section. Where the recordings are, how many, how much room
	they take, and how long they are kept. Keeping fewer days deletes the
	older recordings at once, so it asks first and says how many; after
	that, Rust deletes what has grown old each time the app opens. The folder
	opens in the file manager.
-->
<script lang="ts">
	import {
		buttonStyles,
		CommandTrigger,
		confirm,
		SimpleSelect,
	} from '@epicenter/ui';
	import FolderOpenIcon from '@lucide/svelte/icons/folder-open';
	import { createQuery } from '@tanstack/svelte-query';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { mutation, query, runMutation } from 'wellcrafted/query';

	import { commands } from '#lib/bindings.gen.ts';
	import { toastOnError } from '#lib/feedback.ts';
	import { app, queryClient } from '#lib/queries.ts';

	import SettingsRow from './SettingsRow.svelte';
	import SettingsSection from './SettingsSection.svelte';

	/** The choices for how long to keep recordings; an empty value keeps every one. */
	const KEEP = [
		{ value: '', label: 'Forever' },
		{ value: '7', label: '7 days' },
		{ value: '30', label: '30 days' },
		{ value: '90', label: '90 days' },
		{ value: '365', label: 'A year' },
	];

	// Editing a dictionary invalidates queries. Only scan history when visible.
	let summary: HTMLDivElement;
	let visible = $state(false);
	onMount(() => {
		const observer = new IntersectionObserver(([entry]) => {
			visible = !!entry?.isIntersecting;
		});
		observer.observe(summary);
		return () => observer.disconnect();
	});
	const list = createQuery(() => ({
		...query(app.recordings.list),
		enabled: visible,
	}));
	const size = createQuery(() => ({
		...query(app.recordings.size),
		enabled: visible,
	}));
	const settings = createQuery(() => query(app.settings.read));
	const count = $derived(list.data?.rows.length ?? 0);
	const keepDays = $derived(settings.data?.['recordings.keepDays'] ?? null);
	const keepValue = $derived(keepDays === null ? '' : String(keepDays));
	const keepOptions = $derived(
		KEEP.some((choice) => choice.value === keepValue)
			? KEEP
			: [...KEEP, { value: keepValue, label: `${keepDays} days` }],
	);

	/** `bytes` as a person reads a file's size: `12.4 MB`. */
	function readable(bytes: number) {
		const units = ['bytes', 'KB', 'MB', 'GB', 'TB'];
		let amount = bytes;
		let unit = 0;
		while (amount >= 1000 && unit < units.length - 1) {
			amount /= 1000;
			unit++;
		}
		return `${unit === 0 ? amount : amount.toFixed(amount < 10 ? 1 : 0)} ${units[unit]}`;
	}

	async function keep(days: number | null) {
		const { error: saveError } = await runMutation(
			queryClient,
			mutation(app.settings.update),
			{ 'recordings.keepDays': days },
		);
		if (saveError !== null)
			return toastOnError(saveError, 'Could not save the setting');
		if (days === null) return;
		const { data: deletedCount, error: deleteError } = await runMutation(
			queryClient,
			mutation(app.recordings.deleteOlderThan),
			{ keepDays: days },
		);
		if (deleteError !== null)
			return toastOnError(deleteError, 'Could not delete old recordings');
		if (deletedCount > 0)
			toast.success(
				`Deleted ${deletedCount.toLocaleString()} old ${deletedCount === 1 ? 'recording' : 'recordings'}`,
			);
	}

	async function choose(value: string) {
		if (value === keepValue) return;
		const days = value === '' ? null : Number(value);
		if (days === null) return void keep(days);
		const { data: old, error } = await commands.recordingsCountOlder(days);
		if (error !== null)
			return void toast.error('Could not count the old recordings', {
				description: error,
			});
		if (old === 0) return void keep(days);
		const yes = await confirm({
			title: `Delete ${old.toLocaleString()} ${old === 1 ? 'recording' : 'recordings'}?`,
			description: `Keeping ${days} days deletes every recording older than that now, audio and text, and each one that has reached that age when Whispering opens. This cannot be undone.`,
			confirm: 'Delete them',
		});
		if (yes) await keep(days);
	}

	const reveal = {
		label: 'Open the folder',
		run: async () => {
			const { error } = await commands.filesReveal('current');
			if (error !== null)
				toast.error('Could not open the folder', { description: error });
		},
	};
</script>

<SettingsSection
	description="Whispering keeps transcripts and audio in its data folder on this device."
>
	<div bind:this={summary} class="divide-border divide-y">
		<SettingsRow label="Recordings">
			<span class="text-sm tabular-nums"
				>{list.data && !list.data.error ? count.toLocaleString() : '—'}</span
			>
		</SettingsRow>
		<SettingsRow label="Size on disk">
			<span class="text-sm tabular-nums"
				>{size.data == null ? '—' : readable(size.data)}</span
			>
		</SettingsRow>
	</div>
	<SettingsRow
		label="Keep recordings"
		description={keepDays === null
			? 'Whispering keeps audio and transcripts until you delete them.'
			: 'Whispering deletes older audio and transcripts now and on launch.'}
		for="keep"
	>
		<SimpleSelect
			id="keep"
			label="Keep recordings"
			options={keepOptions}
			class="w-32"
			bind:value={() => keepValue, (value) => void choose(value)}
		/>
	</SettingsRow>
	<SettingsRow
		label="The folder"
		description="Includes your recordings and settings."
	>
		<CommandTrigger
			command={reveal}
			data-slot="button"
			class={buttonStyles({ variant: 'outline' })}
		>
			<FolderOpenIcon aria-hidden="true" />
			{reveal.label}
		</CommandTrigger>
	</SettingsRow>
</SettingsSection>
