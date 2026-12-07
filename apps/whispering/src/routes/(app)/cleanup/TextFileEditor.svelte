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
	file, so a write read back never replaces newer typing. Writes reach
	Rust one at a time, in the order made (the `textFiles` scope in
	`queries.ts`), so the last one is what the file holds.
-->
<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Textarea } from '#lib/components/ui/textarea/index.ts';
	import { toastOnError } from '#lib/components/ui/toast-on-error/index.ts';
	import { createQuery } from '@tanstack/svelte-query';
	import { onDestroy, type Snippet } from 'svelte';
	import { runMutation } from 'wellcrafted/query';
	import type { TextFile } from '#lib/bindings.gen.ts';
	import { queryClient, textFilesMutations, textFilesQueries } from '#lib/queries.ts';
	import SettingsSection from '../settings/SettingsSection.svelte';

	let {
		path,
		legend,
		fallback = '',
		rows,
		placeholder,
		controls,
		children,
	}: {
		path: TextFile;
		legend: string;
		fallback?: string;
		rows: number;
		placeholder?: string;
		/** Controls over the box, given the text it shows and a way to replace it. */
		controls?: Snippet<[text: string, replace: (text: string) => void]>;
		/** The description under the legend. */
		children: Snippet;
	} = $props();

	const file = createQuery(() => textFilesQueries.read(path));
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
		const saved =
			writing.trim() === fallback.trim()
				? await runMutation(queryClient, textFilesMutations.remove, { path })
				: await runMutation(queryClient, textFilesMutations.write, { path, text: writing });
		if (!saved.error) return;
		// The next pause or leaving the box tries again.
		if (written === writing) written = undefined;
		toastOnError(saved, `Could not save ${path}`);
	}

	function edit(typed: string) {
		draft = typed;
		clearTimeout(pending);
		pending = setTimeout(save, PAUSE_MS);
	}

	onDestroy(() => void save());

	async function reset() {
		clearTimeout(pending);
		const removed = await runMutation(queryClient, textFilesMutations.remove, { path });
		if (removed.error) return toastOnError(removed, `Could not reset ${path}`);
		draft = written = undefined;
	}
</script>

<SettingsSection title={legend} description={children}>
	<div class="flex flex-col gap-3 px-4 py-3.5">
		{#if controls}
			{@render controls(text, (replaced) => {
				draft = replaced;
				void save();
			})}
		{/if}
		<Textarea
			{rows}
			{placeholder}
			spellcheck="false"
			aria-label={legend}
			bind:value={() => text, edit}
			onblur={save}
		/>
		{#if fallback && text.trim() !== fallback.trim()}
			<Button variant="ghost" size="sm" class="self-start" onclick={reset}>Reset to built-in</Button>
		{/if}
	</div>
</SettingsSection>
