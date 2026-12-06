<!--
	Cleanup on Home: one card that says whether a chat model cleans up each
	take and which one, and a button that opens what it is told and the
	dictionary under it.

	The instruction text is the only setting. The checkboxes and the style
	are read from the text in the box and edit it one line at a time
	(`cleanup-instruction.ts`); like typing, they change the draft, and Save
	writes `cleanup.md`. Without a saved model there is no instruction to
	edit, but the dictionary is still here: it applies to every transcript.
	Closing the card hides the editors and keeps them, so a draft is not lost.
-->
<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Switch } from '#lib/components/ui/switch/index.ts';
	import { toastOnError } from '#lib/components/ui/toast-on-error/index.ts';
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import { createQuery } from '@tanstack/svelte-query';
	import { runMutation } from 'wellcrafted/query';
	import { DEFAULT_CLEANUP_PROMPT } from '#lib/bindings.gen.ts';
	import { chooseStyle, hasLine, setLine, STYLES, SWITCHES } from '#lib/cleanup-instruction.ts';
	import { queryClient, settingsMutations, settingsQueries } from '#lib/queries.ts';
	import { originOf } from '#lib/transcription-server.ts';
	import TextFileEditor from './settings/TextFileEditor.svelte';

	const settings = createQuery(() => settingsQueries.read());
	const model = $derived(settings.data?.['cleanup.model']);
	/** The cleanup server's host; with no address of its own, cleanup asks the transcription server. */
	const host = $derived.by(() => {
		const origin = originOf(
			settings.data?.['cleanup.baseUrl'] || settings.data?.['transcription.server.baseUrl'] || '',
		);
		return origin && new URL(origin).host;
	});
	let open = $state(false);
</script>

{#if settings.data}
	<section
		class="flex flex-col rounded-xl bg-card px-4 py-3 text-card-foreground shadow-xs ring-1 ring-foreground/10"
		aria-labelledby="cleanup"
	>
		<div class="flex items-center gap-3">
			<h2 id="cleanup" class="flex-1 text-sm font-medium">Clean up</h2>
			{#if model}
				<Switch
					aria-labelledby="cleanup"
					checked={settings.data['cleanup.enabled']}
					onCheckedChange={async (on) => {
						const written = await runMutation(queryClient, settingsMutations.update, {
							'cleanup.enabled': on,
						});
						if (written.error) toastOnError(written, 'Could not change cleanup');
					}}
				/>
			{/if}
		</div>
		<div class="flex flex-wrap items-center justify-between gap-x-3">
			<p class="text-xs text-muted-foreground">
				{#if model}
					{model}{host ? ` at ${host}` : ', with no server to ask'} ·
					<a class="underline underline-offset-2 hover:text-foreground" href="/settings/cleanup">Change</a>
				{:else}
					No chat model is set up to clean up your takes.
					<a class="underline underline-offset-2 hover:text-foreground" href="/settings/cleanup">Set one up</a>
				{/if}
			</p>
			<Button
				variant="link"
				size="sm"
				class="-mr-2.5"
				aria-expanded={open}
				aria-controls="cleanup-edit"
				onclick={() => (open = !open)}
			>
				{model ? 'Edit' : 'Dictionary'}
				<ChevronDownIcon class={open ? 'rotate-180' : ''} />
			</Button>
		</div>
	</section>

	<div id="cleanup-edit" class="flex flex-col gap-6" hidden={!open}>
		{#if model}
			<TextFileEditor path="cleanup.md" legend="Instruction" fallback={DEFAULT_CLEANUP_PROMPT} rows={10}>
				What the cleanup model is told, and the only thing saved, in cleanup.md. A box is ticked when
				its sentence is a line of the text: ticking adds that line, unticking removes it, and your
				own lines stay.
				{#snippet controls(text, replace)}
					<fieldset class="flex flex-col gap-2">
						<legend class="sr-only">What cleanup does</legend>
						{#each SWITCHES as item (item.sentence)}
							<label class="flex items-center gap-2 text-sm">
								<input
									type="checkbox"
									class="size-4 accent-primary"
									checked={hasLine(text, item.sentence)}
									onchange={(event) => replace(setLine(text, item.sentence, event.currentTarget.checked))}
								/>
								{item.label}
							</label>
						{/each}
					</fieldset>
					<div
						role="radiogroup"
						aria-labelledby="cleanup-style"
						class="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm"
					>
						<span id="cleanup-style" class="font-medium">Style</span>
						{#each STYLES as style (style.sentence)}
							<label class="flex items-center gap-2">
								<input
									type="radio"
									name="cleanup-style"
									class="size-4 accent-primary"
									checked={hasLine(text, style.sentence)}
									onchange={() => replace(chooseStyle(text, style.sentence))}
								/>
								{style.label}
							</label>
						{/each}
					</div>
				{/snippet}
			</TextFileEditor>
		{/if}

		<TextFileEditor
			path="dictionary.txt"
			legend="Dictionary"
			rows={6}
			placeholder={'Epicenter\nwhisper ring -> Whispering\num ->'}
		>
			One entry per line, used with or without cleanup. A word on its own is spelled as written.
			<code>heard -> written</code> replaces what was transcribed, and <code>um -></code> with
			nothing after the arrow deletes it.
		</TextFileEditor>
	</div>
{/if}
