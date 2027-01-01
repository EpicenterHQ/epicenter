<script lang="ts">
	import { Button, Spinner } from '@epicenter/ui';
	import { listen } from '@tauri-apps/api/event';
	import { onMount } from 'svelte';
	import { messageOf } from 'wellcrafted/error';

	import {
		commands,
		type Review_Serialize,
		SHORTCUT_REVIEW,
		type ShortcutReview_Serialize,
	} from '#lib/bindings.gen.ts';
	import { getDictation } from '#lib/dictation-view.ts';

	let { oncontinue }: { oncontinue: () => void } = $props();
	const dictation = getDictation();
	const active = $derived(dictation.microphone().kind !== 'idle');
	let token = '';
	let ready = $state(false);
	let waiting = $state(false);
	let words = $state<Review_Serialize>();
	let error = $state<string>();

	async function arm() {
		words = undefined;
		error = undefined;
		token = crypto.randomUUID();
		try {
			await commands.shortcutPractice(token);
			ready = true;
		} catch (failure) {
			error = messageOf(failure);
		}
	}

	onMount(() => {
		let mounted = true;
		const listening = listen<ShortcutReview_Serialize>(
			SHORTCUT_REVIEW,
			({ payload }) => {
				if (!mounted || payload.token !== token) return;
				const result = payload.result;
				waiting = result === null;
				if (!result) return;
				ready = false;
				if (result.Err !== undefined) error = result.Err;
				else if (!result.Ok.text.trim()) error = 'No speech detected.';
				else words = result.Ok;
			},
		);
		void listening
			.then(() => {
				if (mounted) void arm();
			})
			.catch((failure) => (error = messageOf(failure)));
		return () => {
			mounted = false;
			void commands.shortcutPractice(null);
			void listening.then((stop) => stop()).catch(() => {});
		};
	});
</script>

{#if words}
	<h1>Here’s what you said</h1>
	<p
		class="max-h-44 w-full overflow-auto text-xl wrap-anywhere whitespace-pre-wrap select-text"
	>
		{words.text}
	</p>
	{#if words.warning}<p role="alert">{words.warning}</p>{/if}
	<Button
		class="h-12 px-8 text-base"
		command={{ label: 'Continue', disabled: active, run: oncontinue }}
	/>
{:else if error}
	<h1>Try your shortcut again</h1>
	<p role="alert" class="text-destructive">{error}</p>
{:else if waiting}
	<h1>{active ? 'Press again to stop' : 'Preparing your words…'}</h1>
	{#if active}<p>
			Say a few words, then press the same keys again.
		</p>{:else}<Spinner />{/if}
{:else}
	<h1>Try your shortcut</h1>
	{#if ready}
		<p>
			With this window in front, press these keys once to start, speak, then
			press again to stop.
		</p>
		<p class="text-muted-foreground text-sm">
			You’ll see your words here. This practice won’t copy or paste them.
		</p>
	{:else}<Spinner />{/if}
{/if}
{#if words || error}
	<Button
		variant={error ? 'default' : 'outline'}
		command={{ label: 'Try again', disabled: active, run: arm }}
	/>
{/if}
{#if !words}
	<Button
		variant="ghost"
		command={{ label: 'Skip practice', disabled: active, run: oncontinue }}
	/>
{/if}
