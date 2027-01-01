<script module lang="ts">
	// Returning to this screen during a save must keep the same pending
	// operation and any newer edits.
	import type { Draft } from '#lib/home-draft.ts';
	let busy = $state('');
	let message = $state('');
	let warning = $state('');
	let drafts = $state<Record<string, Draft | undefined>>({});
</script>

<script lang="ts">
	import { Button, Input, Textarea } from '@epicenter/ui';
	import { createQuery } from '@tanstack/svelte-query';
	import { mutation, query, runMutation } from 'wellcrafted/query';

	import type { HomeSnapshot } from '#lib/bindings.gen.ts';
	import { afterConfirmation, readDraft, writeDraft } from '#lib/home-draft.ts';
	import { app, queryClient } from '#lib/queries.ts';

	import SettingsSection from './SettingsSection.svelte';

	const snapshot = createQuery(() => query(app.homeDictionary.snapshot));
	let address = $state('');
	const current = $derived(snapshot.data);
	const draft = $derived(current ? drafts[current.home] : undefined);
	const conflict = $derived(
		draft && current && draft.original.revision !== current.revision,
	);

	function keep(home: string, next?: Draft) {
		drafts[home] = next;
		warning = '';
		try {
			writeDraft(localStorage, home, next);
		} catch {
			warning =
				'Could not store changes on this device. Keep this window open.';
		}
	}

	$effect(() => {
		if (!current || current.home in drafts) return;
		try {
			const restored = readDraft(localStorage, current.home);
			keep(current.home, afterConfirmation(restored, current));
		} catch {
			warning = 'Could not open the draft stored on this device.';
		}
	});

	async function update(
		target: string | null,
		save: HomeSnapshot | null = null,
	) {
		if (busy) return;
		busy = save ? 'Saving' : target ? 'Refreshing' : 'Disconnecting';
		message = '';
		try {
			const { data: confirmed, error: updateError } = await runMutation(
				queryClient,
				mutation(app.homeDictionary.update),
				{
					address: target,
					save,
				},
			);
			if (updateError !== null) {
				message = updateError.message;
				return;
			}
			if (confirmed && confirmed.home in drafts) {
				keep(
					confirmed.home,
					afterConfirmation(
						drafts[confirmed.home],
						confirmed,
						save ?? undefined,
					),
				);
			}
			address = '';
			message = save
				? 'Saved to Epicenter.'
				: confirmed
					? 'Updated from Epicenter.'
					: 'Disconnected.';
		} finally {
			busy = '';
		}
	}
</script>

<SettingsSection
	title="Epicenter dictionary"
	description="Optional. Use your Epicenter spellings offline too. For the same phrase, this device’s replacement wins."
>
	<div class="flex flex-col gap-3 px-4 py-3.5">
		{#if current}
			{@const copy = current}
			<div class="flex flex-wrap items-center gap-2">
				<span class="mr-auto text-sm break-all">{copy.home}</span>
				<Button
					variant="outline"
					command={{
						label: 'Refresh',
						disabled: !!busy,
						run: () => update(copy.home),
					}}
				/>
				<Button
					variant="outline"
					command={{
						label: 'Disconnect',
						disabled: !!busy || !!warning,
						run: () => update(null),
					}}
				/>
			</div>
			{#if conflict && draft}
				<p class="text-sm">
					The dictionary on your Epicenter changed. Review both versions and
					edit your draft before saving.
				</p>
				<details>
					<summary>Original version</summary>
					<pre class="whitespace-pre-wrap">{draft.original.text}</pre>
				</details>
				<label
					>Latest version on Epicenter<Textarea
						readonly
						rows={5}
						value={copy.text}
					/></label
				>
			{/if}
			<label
				>{draft ? 'Your draft' : 'Epicenter dictionary'}
				<Textarea
					rows={6}
					spellcheck="false"
					aria-label="Epicenter dictionary"
					value={draft?.text ?? copy.text}
					oninput={(event) => {
						message = '';
						keep(copy.home, {
							original: draft?.original ?? copy,
							text: event.currentTarget.value,
						});
					}}
				/>
			</label>
			{#if draft}
				{@const pending = draft}
				<p class="text-sm">
					Dictation uses the last confirmed copy. {warning
						? ''
						: 'Draft saved on this device.'}
				</p>
				<div class="flex flex-wrap justify-end gap-2">
					<Button
						variant="outline"
						command={{
							label: 'Discard draft',
							disabled: !!busy,
							run: () => {
								keep(copy.home);
								message = '';
							},
						}}
					/>
					{#if conflict}
						<Button
							variant="outline"
							command={{
								label: 'Use reviewed draft',
								disabled: !!busy,
								run: () =>
									keep(copy.home, { original: copy, text: pending.text }),
							}}
						/>
					{:else}
						<Button
							command={{
								label: 'Save to Epicenter',
								pending: busy === 'Saving',
								disabled: !!busy && busy !== 'Saving',
								run: () => update(copy.home, { ...copy, text: pending.text }),
							}}
						/>
					{/if}
				</div>
			{/if}
		{:else if snapshot.error}
			<p>{snapshot.error.message}</p>
		{:else if snapshot.isSuccess}
			<label
				>Epicenter address<Input
					type="url"
					placeholder="https://home.example.com"
					bind:value={address}
				/></label
			>
			<Button
				variant="outline"
				command={{
					label: 'Connect',
					disabled: !!busy || !address.trim(),
					run: () => update(address.trim()),
				}}
			/>
		{/if}
		<span role="status" class="text-sm"
			>{busy ? busy + '…' : message} {warning}</span
		>
	</div>
</SettingsSection>
