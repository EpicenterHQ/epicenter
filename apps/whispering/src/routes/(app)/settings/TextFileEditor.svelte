<!--
	One text file the person edits: the dictionary or the cleanup prompt.

	The box shows the file, or `fallback` when there is none, and saves
	itself: what is typed is written a moment after the typing stops, when
	the box loses the keyboard, and on leaving the page. Only a write that
	fails is said. Text equal to the fallback, or nothing when there is no
	fallback, deletes the file instead, so it keeps following the built-in
	text. Reset appears only when there is built-in text to go back to.
	`controls`, when given, are drawn above the box: they read the text the
	box shows and replace it, which is written at once.

	Once typed in, the box shows what was typed (`draft`) and no longer the
	file. Writes run in the order made (`queries.ts`), so the last text typed
	is what the file holds.
-->
<script lang="ts">
	import { Button, Textarea } from '@epicenter/ui';
	import { createQuery } from '@tanstack/svelte-query';
	import { onDestroy, type Snippet } from 'svelte';
	import { mutation, query, runMutation } from 'wellcrafted/query';

	import type { TextFile } from '#lib/bindings.gen.ts';
	import { toastOnError } from '#lib/feedback.ts';
	import { app, queryClient } from '#lib/queries.ts';

	import SettingsSection from './SettingsSection.svelte';

	let {
		path,
		legend,
		resetLabel,
		fallback = '',
		rows,
		placeholder,
		controls,
		children,
	}: {
		path: TextFile;
		legend: string;
		resetLabel?: string;
		fallback?: string;
		rows: number;
		placeholder?: string;
		/** Controls over the box, given the text it shows and a way to replace it. */
		controls?: Snippet<[text: string, replace: (text: string) => void]>;
		/** The description under the legend. */
		children: Snippet<[hasLocalFile: boolean]>;
	} = $props();

	const file = createQuery(() => query(app.textFiles.read, path));
	let draft = $state<string>();
	const text = $derived(draft ?? file.data ?? fallback);

	/** How long after the last key the text is written, in milliseconds. */
	const PAUSE_MS = 600;
	let pending: ReturnType<typeof setTimeout> | undefined;
	/** The draft last sent to be written, so leaving the box writes nothing twice. */
	let written: string | undefined;

	/** Write the draft now, unless it is already written. */
	async function save() {
		clearTimeout(pending);
		const writing = draft;
		if (writing === undefined || writing === written) return;
		written = writing;
		const { error: saveError } =
			writing.trim() === fallback.trim()
				? await runMutation(queryClient, mutation(app.textFiles.remove), {
						path,
					})
				: await runMutation(queryClient, mutation(app.textFiles.write), {
						path,
						text: writing,
					});
		if (saveError === null) {
			if (draft === writing && writing.trim() === fallback.trim())
				draft = written = undefined;
			return;
		}
		// The next pause or leaving the box tries again.
		if (written === writing) written = undefined;
		toastOnError(saveError, `Could not save ${path}`);
	}

	function edit(typed: string) {
		draft = typed;
		clearTimeout(pending);
		pending = setTimeout(save, PAUSE_MS);
	}

	onDestroy(() => void save());

	async function reset() {
		clearTimeout(pending);
		const { error: resetError } = await runMutation(
			queryClient,
			mutation(app.textFiles.remove),
			{ path },
		);
		if (resetError !== null)
			return toastOnError(resetError, `Could not reset ${path}`);
		draft = written = undefined;
	}
</script>

<SettingsSection title={legend} level={3}>
	{#snippet description()}
		{@render children(file.data != null)}
	{/snippet}
	<div class="flex flex-col gap-3 px-4 py-3.5">
		{#if controls}
			{@render controls(text, (replaced) => {
				draft = replaced;
				void save();
			})}
		{/if}
		<Textarea
			{rows}
			class="field-sizing-fixed"
			{placeholder}
			spellcheck="false"
			aria-label={legend}
			bind:value={() => text, edit}
			onblur={save}
		/>
		{#if resetLabel && (file.data != null || text.trim() !== fallback.trim())}
			<Button
				variant="ghost"
				class="self-start"
				command={{ label: resetLabel, run: reset }}
			/>
		{/if}
	</div>
</SettingsSection>
