<!--
	The list of microphones to record from, on Home and in Settings. A choice
	is saved the moment it is made and used from the next recording on. The
	list asks which microphones are connected each time it opens and when
	the window comes to the front (`queries.ts`), so one plugged in a
	moment ago is there.

	The choice is a preference. While the saved microphone is not connected
	it stays the choice, the list says so, and recordings use the system default.

	`compact` is Home's form: a quiet line under the recorder that names the
	microphone, so switching takes one click and never a trip to Settings.
-->
<script lang="ts">
	import type { Input } from '@epicenter/recorder/native';
	import { SimpleSelect } from '@epicenter/ui';
	import MicIcon from '@lucide/svelte/icons/mic';
	import { createQuery } from '@tanstack/svelte-query';
	import { mutation, query, runMutation } from 'wellcrafted/query';

	import { toastOnError } from '#lib/feedback.ts';
	import { app, queryClient } from '#lib/queries.ts';

	let {
		id,
		compact = false,
		disabled = false,
	}: { id?: string; compact?: boolean; disabled?: boolean } = $props();

	/** The value the list gives the system default; a microphone's own id never looks like it. */
	const DEFAULT = '';

	const connected = createQuery(() => query(app.microphones.list));
	const inputs = $derived<Input[]>(connected.data ?? []);
	const settings = createQuery(() => query(app.settings.read));
	const chosen = $derived(settings.data?.microphone ?? DEFAULT);
	const systemDefault = $derived(inputs.find((input) => input.isDefault));
	const defaultLabel = $derived(
		`System default${systemDefault ? ` (${systemDefault.name})` : ''}`,
	);
	const saved = $derived(inputs.find((input) => input.id === chosen));
	/** The saved microphone is not in the list that was just read. */
	const missing = $derived(
		chosen !== DEFAULT && connected.data !== undefined && !saved,
	);
	const options = $derived([
		{
			value: DEFAULT,
			label: compact
				? (systemDefault?.name ?? 'System default microphone')
				: defaultLabel,
		},
		...(missing
			? [
					{
						value: chosen,
						label: `Saved microphone not connected. Using ${systemDefault?.name ?? 'the system default'}.`,
					},
				]
			: []),
		...inputs.map((input) => ({ value: input.id, label: input.name })),
	]);

	async function choose(value: string) {
		const { error: saveError } = await runMutation(
			queryClient,
			mutation(app.settings.update),
			{
				microphone: value === DEFAULT ? null : value,
			},
		);
		toastOnError(saveError, 'Could not save the microphone');
	}
</script>

<SimpleSelect
	{id}
	label="Microphone"
	variant={compact ? 'ghost' : 'default'}
	size={compact ? 'sm' : 'default'}
	{options}
	{disabled}
	icon={compact ? MicIcon : undefined}
	bind:value={() => chosen, (value) => void choose(value)}
	onOpenChange={(open) => {
		if (open) void connected.refetch();
	}}
	class={compact ? 'max-w-72' : 'w-full'}
/>
