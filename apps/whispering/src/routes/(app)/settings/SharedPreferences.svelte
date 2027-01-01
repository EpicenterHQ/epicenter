<script lang="ts">
	import { Button, Textarea } from '@epicenter/ui';
	import { createQuery, useIsMutating } from '@tanstack/svelte-query';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { mutation, query, runMutation } from 'wellcrafted/query';

	import type { HomeSnapshot, PrefKey } from '#lib/bindings.gen.ts';
	import { toastOnError } from '#lib/feedback.ts';
	import { afterSave, parseDraft } from '#lib/home-draft.ts';
	import { app, queryClient } from '#lib/queries.ts';

	import SettingsSection from './SettingsSection.svelte';

	let {
		accountId,
		personal,
		inUse = true,
	}:
		| { accountId: string; personal?: never; inUse?: boolean }
		| { personal: HomeSnapshot; accountId?: never; inUse?: never } = $props();
	const source = $derived(personal ? 'Your Epicenter' : 'Epicenter Cloud');

	const snapshot = createQuery(() => ({
		...query(app.cloudPrefs.snapshot),
		enabled: !personal,
	}));
	const refreshing = useIsMutating({ mutationKey: app.cloudPrefs.refresh.key });
	let pending = $state<PrefKey | 'refresh' | null>(null);

	// Never show a cached snapshot belonging to a different account.
	const confirmed = $derived(
		personal ?? (snapshot.data?.accountId === accountId ? snapshot.data : null),
	);

	type FieldSpec = {
		key: PrefKey;
		label: string;
		placeholder: string;
		saveLabel: string;
		clearLabel: string;
		clearedNotice: string;
	};

	const FIELDS: readonly FieldSpec[] = [
		{
			key: 'dictionary',
			label: 'Shared dictionary',
			placeholder: 'Epicenter\nwhisper ring -> Whispering',
			saveLabel: 'Save dictionary',
			clearLabel: 'Clear shared dictionary',
			clearedNotice: 'Cleared on another device.',
		},
		{
			key: 'cleanupPrompt',
			label: 'Shared cleanup prompt',
			placeholder:
				"Unset — uses Whispering's built-in instruction unless overridden by cleanup.md on this device.",
			saveLabel: 'Save prompt',
			clearLabel: 'Use built-in default',
			clearedNotice: 'Cleared (using built-in default) on another device.',
		},
	];

	function confirmedValue(key: PrefKey): string | null {
		return key === 'dictionary'
			? (confirmed?.dictionary ?? null)
			: (confirmed?.cleanupPrompt ?? null);
	}

	// Rust owns the confirmed snapshot. Only unfinished edits live in this
	// webview, on this device. The parent keys this editor by account.
	type Draft = { base: string | null; text: string | null };
	let drafts = $state<Partial<Record<PrefKey, Draft>>>({});
	let warnings = $state<Partial<Record<PrefKey, string>>>({});
	let mounted = false;

	function storageKey(key: PrefKey) {
		if (personal)
			return key === 'dictionary'
				? 'dictionary-draft:' + personal.home
				: 'prompt-draft:' + personal.home;
		return `whispering:preferences:${accountId}:${key}`;
	}

	onMount(() => {
		mounted = true;
		for (const { key } of FIELDS) {
			try {
				const raw = localStorage.getItem(storageKey(key));
				if (raw === null) continue;
				drafts[key] = parseDraft(raw, personal?.home);
			} catch {
				warnings[key] =
					'Could not read the local draft. Editing replaces the stored copy.';
			}
		}
		return () => {
			mounted = false;
		};
	});

	function keep(key: PrefKey, draft?: Draft) {
		drafts[key] = draft;
		try {
			if (draft) localStorage.setItem(storageKey(key), JSON.stringify(draft));
			else localStorage.removeItem(storageKey(key));
			delete warnings[key];
		} catch {
			warnings[key] = draft
				? 'Could not save this draft on the device. Copy your text before leaving.'
				: 'Could not remove the stored draft. It may reappear next time.';
		}
	}

	function edit(key: PrefKey, text: string) {
		const base = drafts[key] ? drafts[key].base : confirmedValue(key);
		keep(key, { base, text });
	}

	async function refresh() {
		if (pending) return;
		pending = 'refresh';
		try {
			const { data: fresh, error } = personal
				? await runMutation(queryClient, mutation(app.homePreferences.update), {
						address: personal.home,
						save: null,
					})
				: await runMutation(
						queryClient,
						mutation(app.cloudPrefs.refresh),
						undefined,
					);
			if (!mounted) return;
			if (error !== null)
				return toastOnError(error, 'Could not refresh shared preferences');
			if (
				!fresh ||
				('home' in fresh
					? fresh.home !== personal?.home
					: fresh.accountId !== accountId)
			)
				return;
			for (const { key } of FIELDS) {
				// Recover a lost save reply only on an exact match. An empty
				// dictionary and a deleted dictionary are different records.
				if (drafts[key]?.text === fresh[key]) keep(key);
			}
			toast.success('Updated from ' + source);
		} finally {
			pending = null;
		}
	}

	async function save(
		field: FieldSpec,
		next: string | null,
		base: string | null,
	) {
		const { key } = field;
		if (pending || !confirmed) return;
		pending = key;
		// A pending deletion must survive conflicts and lost replies too.
		if (next === null) keep(key, { base, text: null });
		try {
			let conflict: boolean;
			if (personal) {
				const { data, error } = await runMutation(
					queryClient,
					mutation(app.homePreferences.update),
					{
						address: personal.home,
						save: { key, base, next },
					},
				);
				if (!mounted) return;
				if (error) return toastOnError(error, 'Could not save to ' + source);
				if (!data || data.home !== personal.home) return;
				conflict = data[key] !== next;
			} else {
				if (!accountId) return;
				const { data, error } = await runMutation(
					queryClient,
					mutation(app.cloudPrefs.save),
					{
						expectedAccountId: accountId,
						key,
						base,
						next,
					},
				);
				if (!mounted) return;
				if (error) return toastOnError(error, 'Could not save to ' + source);
				if (data.prefs.accountId !== accountId) return;
				conflict = data.outcome === 'conflict';
			}
			if (conflict) {
				toast.warning('Changed on another device. Review before replacing.');
				return;
			}
			keep(key, afterSave(drafts[key], next));
			toast.success((next === null ? 'Cleared in ' : 'Saved to ') + source);
		} finally {
			pending = null;
		}
	}
</script>

<SettingsSection
	title={source}
	level={3}
	description="Save to share edits. Refresh to check for changes."
>
	<div class="flex flex-col gap-5 px-4 py-3.5">
		<div class="flex flex-wrap items-center justify-between gap-2">
			<div
				class="text-muted-foreground min-w-0 flex-1 basis-52 text-sm"
				role="status"
			>
				{#if !personal && refreshing.current}
					Checking Epicenter Cloud…
				{:else if !personal && snapshot.error}
					<span class="text-destructive">{snapshot.error.message}</span>
				{:else if !confirmed}
					Refresh to load your shared preferences before saving.
				{:else if !inUse}
					These entries are not used on this device. Choose Epicenter Cloud
					above to use them.
				{:else}
					Whispering uses the last saved copy, even offline.
				{/if}
			</div>
			<Button
				variant="outline"
				command={{
					label: pending === 'refresh' ? 'Refreshing…' : 'Refresh',
					disabled: !!pending || (!personal && !!refreshing.current),
					run: refresh,
				}}
			/>
		</div>

		{#each FIELDS as field, index (field.key)}
			{@const draft = drafts[field.key]}
			{@const serverVal = confirmedValue(field.key)}
			{@const saving = pending === field.key}
			{@const cannotSave =
				!confirmed ||
				(!personal && !!refreshing.current) ||
				(!!pending && !saving)}
			<div
				class="flex flex-col gap-2"
				class:border-t={index > 0}
				class:pt-4={index > 0}
			>
				<label class="flex flex-col gap-1.5">
					<span class="text-sm font-medium">{field.label}</span>
					<Textarea
						rows={5}
						class="field-sizing-fixed"
						spellcheck="false"
						placeholder={field.placeholder}
						value={(draft ? draft.text : serverVal) ?? ''}
						oninput={(event) => edit(field.key, event.currentTarget.value)}
					/>
				</label>
				{#if draft?.text === null}
					<p class="text-sm">
						Pending deletion. Save to remove the shared copy.
					</p>
				{:else if draft && !saving && (!confirmed || draft.base === serverVal)}
					<p class="text-muted-foreground text-sm" role="status">
						Draft on this device · Not shared yet
					</p>
				{/if}
				{#if warnings[field.key]}
					<p role="alert">{warnings[field.key]}</p>
				{/if}
				{#if draft && confirmed && draft.base !== serverVal}
					<div
						class="flex flex-col gap-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-sm"
					>
						<p class="font-medium">{field.label} changed on another device.</p>
						{#if serverVal !== null}
							<label class="flex flex-col gap-1">
								<span class="text-muted-foreground text-xs"
									>Latest version in {source}</span
								>
								<Textarea readonly rows={4} value={serverVal} />
							</label>
						{:else}
							<p class="text-muted-foreground text-xs">{field.clearedNotice}</p>
						{/if}
						<div class="flex flex-wrap justify-end gap-2">
							<Button
								variant="outline"
								command={{
									label: 'Discard my draft',
									disabled: saving,
									run: () => keep(field.key),
								}}
							/>
							<Button
								command={{
									label:
										draft.text === null
											? 'Delete the latest version'
											: 'Replace with my draft',
									pending: saving,
									disabled: cannotSave,
									run: () => save(field, draft.text, serverVal),
								}}
							/>
						</div>
					</div>
				{:else}
					<div class="flex flex-wrap justify-end gap-2">
						{#if draft}
							<Button
								variant="outline"
								command={{
									label: 'Discard draft',
									disabled: saving,
									run: () => keep(field.key),
								}}
							/>
							<Button
								command={{
									label:
										draft.text === null ? field.clearLabel : field.saveLabel,
									pending: saving,
									disabled: cannotSave,
									run: () => save(field, draft.text, draft.base),
								}}
							/>
						{:else if serverVal !== null}
							<Button
								variant="outline"
								command={{
									label: field.clearLabel,
									pending: saving,
									disabled: cannotSave,
									run: () => save(field, null, serverVal),
								}}
							/>
						{/if}
					</div>
				{/if}
			</div>
		{/each}
	</div>
</SettingsSection>
