<!--
	One text file the person edits: the dictionary or the cleanup prompt.

	The box shows the file, or `fallback` when there is none. What the person
	types stays a draft until Save. Saving the fallback itself, or nothing
	when there is no fallback, deletes the file instead, so it keeps following
	the built-in text. Reset appears only when there is built-in text to go
	back to. `controls`, when given, are drawn above the box: they read the
	text the box shows and replace it, as typing would, so they too only
	change the draft.
-->
<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Textarea } from '#lib/components/ui/textarea/index.ts';
	import { toastOnError } from '#lib/components/ui/toast-on-error/index.ts';
	import { createQuery } from '@tanstack/svelte-query';
	import type { Snippet } from 'svelte';
	import { toast } from 'svelte-sonner';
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
	const own = $derived(typeof file.data === 'string');
	const text = $derived(draft ?? file.data ?? fallback);

	async function save() {
		if (draft === undefined) return;
		const saved =
			draft.trim() === fallback.trim()
				? await runMutation(queryClient, textFilesMutations.remove, { path })
				: await runMutation(queryClient, textFilesMutations.write, { path, text: draft });
		if (saved.error) return toastOnError(saved, `Could not save ${path}`);
		draft = undefined;
		toast.success(`${legend} saved`);
	}

	async function reset() {
		const removed = await runMutation(queryClient, textFilesMutations.remove, { path });
		if (removed.error) return toastOnError(removed, `Could not reset ${path}`);
		draft = undefined;
	}
</script>

<SettingsSection title={legend} description={children}>
	<div class="flex flex-col gap-3 px-4 py-3.5">
		{#if controls}{@render controls(text, (replaced) => (draft = replaced))}{/if}
		<Textarea
			{rows}
			{placeholder}
			spellcheck="false"
			aria-label={legend}
			bind:value={() => text, (typed) => (draft = typed)}
		/>
		<div class="flex gap-2">
			<Button variant="outline" size="sm" disabled={draft === undefined} onclick={save}>Save</Button>
			{#if fallback && (own || draft !== undefined)}
				<Button variant="ghost" size="sm" onclick={reset}>Reset to built-in</Button>
			{/if}
		</div>
	</div>
</SettingsSection>
