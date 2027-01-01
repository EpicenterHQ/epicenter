<script lang="ts">
	import { page } from '$app/state';
	import { Button, confirm } from '@epicenter/ui';
	import { createQuery } from '@tanstack/svelte-query';
	import { mutation, query, runMutation } from 'wellcrafted/query';

	import { copyText, toastOnError } from '#lib/feedback.ts';
	import { app, queryClient } from '#lib/queries.ts';
	import { showResult } from '#lib/result.ts';

	// Settings can show the recovery banner without opening every transcript.
	const settings = $derived(page.url.pathname.startsWith('/settings'));
	const pending = createQuery(() => ({
		...query(app.recordings.unsaved),
		enabled: settings,
	}));
	const history = createQuery(() => ({
		...query(app.recordings.list),
		enabled: !settings,
	}));
	const unsaved = $derived(settings ? pending.data : history.data?.unsaved);
	const focusId = $derived(page.url.searchParams.get('recover'));
	const items = $derived(
		(unsaved ?? []).toSorted(
			(a, b) => Number(b.id === focusId) - Number(a.id === focusId),
		),
	);
	let resolving = $state(false);

	async function resolve(id: string, discard: boolean) {
		if (resolving) return;
		resolving = true;
		try {
			if (
				discard &&
				!(await confirm({
					title: 'Discard unsaved text?',
					description:
						'This permanently removes these words from memory. Existing files stay unchanged.',
					confirm: 'Discard unsaved text',
				}))
			)
				return;
			const { error } = await runMutation(
				queryClient,
				mutation(app.recordings.resolve),
				{ id, discard },
			);
			toastOnError(
				error,
				discard ? 'Could not discard text' : 'Could not save transcript',
			);
		} finally {
			resolving = false;
		}
	}
</script>

{#if items.length}
	{#if page.url.pathname === '/recordings'}
		{#key page.url.search}
			<section
				aria-label="Unsaved transcripts"
				class="bg-muted/40 max-h-[45vh] shrink-0 overflow-y-auto border-b px-6 py-4 text-sm"
			>
				<h2 class="font-semibold" role="alert">
					{page.url.searchParams.has('quit')
						? 'Whispering stayed open to protect unsaved text'
						: 'Unsaved text'}
				</h2>
				<p>
					Save or discard each transcript before quitting. A crash or forced
					quit can lose these words.
				</p>
				{#each items as item (item.id)}
					<article class="mt-3 space-y-2 border-t pt-3">
						<p class="font-medium">
							{#if item.note.status === 'failed'}
								Copy and save failed. These words are only available while
								Whispering stays open.
							{:else}
								{item.note.status === 'pasted'
									? 'Paste sent'
									: item.note.status === 'transcribed'
										? 'Transcribed'
										: showResult(item.note).label} · Could not save to History
							{/if}
						</p>
						<p
							class="bg-background rounded-md border p-3 break-words whitespace-pre-wrap select-text"
						>
							{item.text}
						</p>
						<p class="text-muted-foreground break-words">{item.error}</p>
						<div class="flex flex-wrap gap-2">
							<Button
								command={{
									label: 'Copy',
									run: () => copyText(item.text, 'Text'),
								}}
							/>
							<Button
								variant="outline"
								command={{
									label: 'Try saving again',
									disabled: resolving,
									run: () => resolve(item.id, false),
								}}
							/>
							<Button
								variant="ghost"
								command={{
									label: 'Discard unsaved text',
									disabled: resolving,
									run: () => resolve(item.id, true),
								}}
							/>
						</div>
					</article>
				{/each}
			</section>
		{/key}
	{:else}
		<a class="bg-muted border-b px-6 py-3 text-sm underline" href="/recordings"
			>Unsaved text · Review in History ({items.length})</a
		>
	{/if}
{/if}
