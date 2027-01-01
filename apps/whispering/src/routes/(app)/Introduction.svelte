<script lang="ts">
	import { page } from '$app/state';
	import {
		Button,
		buttonStyles,
		cn,
		CommandTrigger,
		Shortcut,
		Spinner,
		Textarea,
	} from '@epicenter/ui';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import Check from '@lucide/svelte/icons/check';
	import FolderOpen from '@lucide/svelte/icons/folder-open';
	import Lock from '@lucide/svelte/icons/lock-keyhole';
	import TextCursor from '@lucide/svelte/icons/text-cursor';
	import { createQuery } from '@tanstack/svelte-query';
	import { mutation, query, runMutation } from 'wellcrafted/query';

	import microphone from '#lib/assets/studio-microphone.png';
	import { commands } from '#lib/bindings.gen.ts';
	import { getDictation } from '#lib/dictation-view.ts';
	import { toastOnError } from '#lib/feedback.ts';
	import { modelDownloads } from '#lib/model-downloads.svelte.ts';
	import { app, queryClient } from '#lib/queries.ts';
	import { sectionHref } from '#lib/settings-sections.ts';

	import FirstRun from './FirstRun.svelte';
	import Permission from './Permission.svelte';
	import RecorderPanel from './RecorderPanel.svelte';
	import RecordingBar from './RecordingBar.svelte';
	import ShortcutPractice from './ShortcutPractice.svelte';

	let { onfinish }: { onfinish: () => void } = $props();
	const dictation = getDictation();
	const settings = createQuery(() => query(app.settings.read));
	const needs = createQuery(() => query(app.needs.list));
	const permission = createQuery(() => query(app.microphones.pending));
	const models = createQuery(() => query(app.models.list));
	const chosen = $derived(settings.data?.['transcription.local.model']);
	const missing = $derived(needs.data?.some((n) => n.need === 'model'));
	const model = $derived(missing && models.data?.find((m) => m.id === chosen));
	const denied = $derived(
		dictation.needs().some((n) => n.need === 'microphone'),
	);
	const blocked = $derived(
		dictation.needs().some((n) => n.need === 'accessibility'),
	);
	let asking = $state(false);
	const active = $derived(dictation.microphone().kind !== 'idle');
	// The record step can still be waiting for permissions or a model.
	let recorder = $state<RecorderPanel>();
	let downloadError = $state<string>();
	let waiting = $state(false);
	let warning = $state<string>();
	let copied = $state(false);
	let copyError = $state(false);
	let draft = $state<string>();
	let saving = $state(false);

	async function request() {
		if (!permission.data || asking) return;
		asking = true;
		const { error } = await runMutation(
			queryClient,
			mutation(app.microphones.request),
			undefined,
		);
		asking = false;
		if (!denied) toastOnError(error, 'Could not request microphone access');
	}

	async function start() {
		if (waiting || active) return;
		waiting = true;
		warning = undefined;
		try {
			const { data, error } = await commands.microphonePractice();
			if (error !== null) warning = error;
			else if (!data.text.trim()) warning = 'No speech detected.';
			else {
				go('review');
				copied = copyError = false;
				draft = data.text;
				warning = data.warning ?? undefined;
			}
		} catch (error) {
			warning = String(error);
		} finally {
			waiting = false;
		}
	}
	const stages = {
		welcome: 'Welcome',
		upgrade: 'Welcome',
		mic: 'Microphone',
		record: 'Dictation',
		review: 'Dictation',
		paste: 'Output',
		access: 'Output',
		shortcut: 'Shortcut',
		done: 'Finish',
	};
	type Step = keyof typeof stages;
	let trail = $state<Step[]>([]);
	const step = $derived(trail.at(-1));
	const legacy = createQuery(() => ({
		...query(app.files.legacy),
		enabled: step === 'welcome',
	}));
	const needsMic = $derived(denied || permission.data !== false || asking);
	const share = $derived(chosen ? modelDownloads.share(chosen) : undefined);
	const unavailable = $derived(
		needs.isError ||
			permission.isError ||
			settings.isError ||
			needs.data?.some((n) => n.need === 'server') ||
			(missing && !model && !models.isPending),
	);
	const pasting = $derived(settings.data?.['output.paste']);
	const locked = $derived(active || saving);
	let backwards = $state(false);
	let showMic = $state(false);

	function go(next: Step) {
		backwards = false;
		trail.push(next);
	}

	function back() {
		backwards = true;
		trail.pop();
	}

	// Decide where to resume once. Returning from System Settings can move
	// past a permission page, but it must never open a recording.
	$effect(() => {
		if (needs.isPending || permission.isPending || settings.isPending) return;
		if (!step) {
			showMic = needsMic;
			go(
				page.url.searchParams.has('intro') || missing || needsMic
					? 'welcome'
					: 'record',
			);
		} else if (step === 'mic' && !needsMic) {
			trail[trail.length - 1] = 'record';
		} else if (step === 'access' && !blocked && needs.isSuccess) {
			trail[trail.length - 1] = 'shortcut';
		}
	});
	const progress = $derived([
		'Welcome',
		...(showMic ? ['Microphone'] : []),
		'Dictation',
		'Output',
		'Shortcut',
		'Finish',
	]);
	const index = $derived(step ? progress.indexOf(stages[step]) : 0);

	async function download() {
		if (!model || share !== undefined) return;
		downloadError = undefined;
		const { error } = await modelDownloads.start(model.id);
		downloadError = error?.message;
	}

	async function paste() {
		if (!pasting) {
			saving = true;
			const { error } = await runMutation(
				queryClient,
				mutation(app.settings.update),
				{ 'output.paste': true },
			);
			if (error) {
				saving = false;
				return toastOnError(error, 'Could not enable automatic paste');
			}
		}
		saving = true;
		const current = await needs.refetch();
		saving = false;
		if (current.isError)
			return toastOnError(current.error, 'Could not check paste access');
		go(
			current.data?.some((n) => n.need === 'accessibility')
				? 'access'
				: 'shortcut',
		);
	}
	const previous = $derived({
		label: 'Back',
		disabled: locked || waiting || asking || trail.length < 2,
		run: back,
	});
</script>

<svelte:head><title>Welcome to Whispering</title></svelte:head>
{#if active && !recorder}<RecordingBar />{/if}
<div class="guide flex min-h-0 flex-1 flex-col overflow-y-auto p-3 sm:p-6">
	<nav
		aria-label="Setup"
		class="mx-auto flex w-full max-w-3xl items-center justify-between gap-1"
	>
		<CommandTrigger
			class={cn(
				buttonStyles({ variant: 'ghost' }),
				trail.length < 2 ? 'invisible' : '',
			)}
			command={previous}
			><ArrowLeft aria-hidden="true" /> {previous.label}</CommandTrigger
		>
		{#if step}
			<div
				class="flex flex-col items-center gap-2 text-xs font-medium tabular-nums"
			>
				<span
					>{step === 'review'
						? 'Your words'
						: step === 'access'
							? 'Accessibility'
							: stages[step]} · {index + 1} of {progress.length}</span
				>
				<div class="flex gap-1">
					{#each progress as _, i}
						<span
							class="h-1 w-3 rounded-full sm:w-6 {i <= index
								? 'bg-primary'
								: 'bg-foreground/15'}"
						></span>
					{/each}
				</div>
			</div>
		{/if}
		<Button
			variant="ghost"
			class={step === 'done' ? 'invisible' : ''}
			command={{ label: 'Skip setup', disabled: locked, run: onfinish }}
		/>
	</nav>
	<div class="mx-auto my-auto w-full max-w-xl py-5 text-center">
		{#key step}
			<section
				class="panel flex flex-col items-center gap-5 rounded-[2rem] px-5 py-8 sm:px-10 sm:py-10"
				class:backwards
				aria-live="polite"
			>
				{#if !step || (step === 'welcome' && missing && models.isPending)}
					<Spinner />
				{:else if unavailable && (step === 'welcome' || step === 'record')}
					<h1>Choose how to transcribe</h1>
					<a class={buttonStyles()} href={sectionHref('dictation')}
						>Check transcription settings</a
					>
				{:else if step === 'welcome'}
					<FirstRun
						model={model || undefined}
						onstart={() => {
							void download();
							go(needsMic ? 'mic' : 'record');
						}}
					/>
					{#if legacy.data}
						<Button
							variant="link"
							command={{
								label: 'Where are my Whispering 7 files?',
								run: () => go('upgrade'),
							}}
						/>
					{/if}
				{:else if step === 'upgrade'}
					<h1>Your Whispering 7 files</h1>
					<p>
						Whispering 8 starts with an empty history. Your old files stay where
						they are. You can continue without moving anything.
					</p>
					{#if legacy.data}
						{@const folder = legacy.data}
						{#if folder === 'legacyRecordings'}
							<p class="text-muted-foreground">
								Open a .md file to read a transcript. Look for audio with the
								same name. Copy anything you want to keep to a safe place.
							</p>
						{:else}
							<p class="text-muted-foreground">
								We found transformation files. For older recordings, check
								Whispering 7 or your backups.
							</p>
						{/if}
						{@const reveal = {
							label:
								folder === 'legacyRecordings'
									? 'Open previous recordings folder'
									: 'Open Whispering 7 folder',
							run: async () => {
								const { error } = await commands.filesReveal(folder);
								if (error !== null)
									toastOnError({ message: error }, 'Could not open the folder');
							},
						}}
						<CommandTrigger
							class={buttonStyles({ variant: 'outline' })}
							command={reveal}
							><FolderOpen aria-hidden="true" /> {reveal.label}</CommandTrigger
						>
					{/if}
					<Button command={{ label: 'Back to setup', run: back }} />
				{:else if step === 'mic' || (step === 'record' && needsMic && !waiting)}
					<img src={microphone} alt="" class="size-32 drop-shadow-xl" />
					<h1>Allow microphone access</h1>
					{#if denied}
						<Permission kind="microphone" primary />
					{:else}
						<p>
							Whispering needs your microphone to hear you. Choose <strong
								>Allow</strong
							> when prompted. You decide when recording starts.
						</p>
						<Button
							class="h-12 px-8 text-base"
							command={{
								label: asking ? 'Waiting for microphone access…' : 'Continue',
								pending: asking,
								run: request,
							}}
						/>
					{/if}
				{:else if step === 'record'}
					{#if missing || share !== undefined}
						<h1>Preparing your model</h1>
					{:else}
						{#if waiting && dictation.microphone().kind === 'listening'}
							<h1>Say something like…</h1>
							<p class="text-xl">“Remind me to call Alex tomorrow.”</p>
						{:else}
							<h1>Your first dictation</h1>
							{#if !waiting && !active}
								<p>
									Click <strong>Start recording</strong>. We’ll show you what to
									say.
								</p>
							{/if}
						{/if}
						<div class="w-full">
							<RecorderPanel
								bind:this={recorder}
								{denied}
								audioOnly={false}
								practice={{ start, pending: waiting }}
							/>
						</div>
						{#if warning}
							<p role="alert" class="text-destructive text-sm">{warning}</p>
							<Button
								variant="outline"
								command={{
									label: 'Continue without practice',
									disabled: active,
									run: () => go('paste'),
								}}
							/>
						{/if}
					{/if}
				{:else if step === 'review'}
					<Check class="emblem" />
					<h1>Here are your words</h1>
					<Textarea
						aria-label="Practice transcript"
						class="text-lg"
						rows={3}
						bind:value={draft}
						oninput={() => {
							copied = copyError = false;
						}}
					/>
					{#if warning}<p role="alert">{warning}</p>{/if}
					<p class="text-muted-foreground text-sm">
						Edit before copying. Your edits only apply to this copy.
					</p>
					<div class="flex flex-wrap justify-center gap-2">
						<Button
							variant="outline"
							command={{
								label: copied ? 'Copied' : 'Copy',
								disabled: !draft?.trim(),
								run: async () => {
									const words = draft;
									if (!words) return;
									try {
										await navigator.clipboard.writeText(words);
										copied = draft === words;
										copyError = false;
									} catch {
										copied = false;
										copyError = true;
									}
								},
							}}
						/>
						<Button
							variant="outline"
							command={{
								label: 'Try again',
								disabled: active,
								run: () => {
									warning = undefined;
									trail.pop();
								},
							}}
						/>
					</div>
					{#if copyError}<p role="alert">
							Could not copy. Select the words above and copy them manually.
						</p>{/if}
					<Button
						class="h-12 px-8 text-base"
						command={{
							label: 'Continue',
							disabled: active,
							run: () => go('paste'),
						}}
					/>
				{:else if step === 'paste'}
					<TextCursor class="emblem" />
					<h1>Type anywhere</h1>
					<p>
						Put your cursor where you want your words. With automatic paste,
						keep it there until Whispering finishes.
					</p>
					<p class="text-muted-foreground text-sm">
						{pasting && !blocked
							? 'Automatic paste is on.'
							: 'You can also paste manually from the clipboard.'}
					</p>
					<Button
						class="h-12 px-6 text-base"
						command={{
							label: pasting ? 'Continue' : 'Enable automatic paste',
							disabled: active,
							pending: saving,
							run: paste,
						}}
					/>
					{#if !pasting || blocked}<Button
							variant="ghost"
							command={{
								label: 'Maybe later',
								disabled: locked,
								run: () => go('shortcut'),
							}}
						/>{/if}
				{:else if step === 'access'}
					<Lock class="emblem" />
					<h1>Allow automatic paste</h1>
					<Permission kind="accessibility" primary />
					<p class="text-muted-foreground text-sm">
						Come back here after turning it on.
					</p>
					<Button
						variant="ghost"
						command={{
							label: 'Skip for now',
							disabled: active,
							run: () => go('shortcut'),
						}}
					/>
				{:else}
					{#if step === 'done'}
						<Check class="emblem" />
						<h1>Setup complete</h1>
					{/if}
					{#if dictation.shortcut()}
						<kbd
							aria-label={dictation.shortcut()}
							data-slot="kbd-group"
							class="keys inline-flex items-center gap-2"
						>
							{#each dictation.shortcutKeys() as key}<Shortcut
									label={key}
								/>{/each}
						</kbd>
						{#if step === 'shortcut'}
							<ShortcutPractice oncontinue={() => go('done')} />
						{:else}
							<p>
								Press once to start dictating in any app and again to stop. {pasting &&
								!blocked
									? 'Keep your cursor in place until Whispering finishes.'
									: 'Paste your words from the clipboard.'}
							</p>
						{/if}
					{:else}
						{#if step === 'shortcut'}<h1>Choose a shortcut</h1>{/if}
						<p>You can always start recording from Home.</p>
						<a
							class={buttonStyles({ variant: 'outline' })}
							href={sectionHref('shortcuts')}>Set a recording shortcut</a
						>
						{#if step === 'shortcut'}<Button
								command={{ label: 'Continue', run: () => go('done') }}
							/>{/if}
					{/if}
					{#if step === 'done'}<Button
							class="h-12 px-8 text-base"
							command={{
								label: 'Open Whispering',
								disabled: active,
								run: onfinish,
							}}
						/>{/if}
				{/if}
				{#if (step === 'mic' || step === 'record') && model}
					{#if share !== undefined}
						<div class="w-full max-w-sm text-sm tabular-nums" role="status">
							<progress
								value={share}
								class="accent-primary h-1.5 w-full"
								aria-label="Downloading {model.name}"
							></progress>
							Downloading {model.name} · {Math.round(share * 100)}%
						</div>
					{:else}
						{#if downloadError}<p role="alert" class="text-destructive">
								{downloadError}
							</p>{/if}
						<Button
							variant="outline"
							command={{
								label: `${downloadError ? 'Try again' : 'Download model'} · ${Math.round(
									model.sizeBytes / 1_000_000,
								)} MB`,
								run: download,
							}}
						/>
					{/if}
				{/if}
			</section>
		{/key}
	</div>
</div>

<style>
	.guide {
		--primary: var(--color-emerald-700);
		--primary-foreground: white;
		background:
			radial-gradient(
				ellipse at 50% 31%,
				#10b98178,
				#34d39935 35%,
				transparent 73%
			),
			radial-gradient(ellipse at 90% 100%, #14b8a62b, transparent 60%);
	}
	:global(.dark) .guide {
		--primary: var(--color-emerald-300);
		--primary-foreground: var(--color-emerald-950);
	}
	.panel {
		background: linear-gradient(
			165deg,
			color-mix(in oklch, var(--card) 76%, transparent),
			var(--card) 74%
		);
		box-shadow:
			inset 0 1px 0 #ffffff66,
			0 1px 2px #022c2220,
			0 24px 75px -24px #022c2255;
	}
	.panel :global(h1) {
		font-size: clamp(1.65rem, 4vw, 2.1rem);
		font-weight: 650;
		line-height: 1.12;
		letter-spacing: -0.04em;
	}
	.panel :global(.emblem) {
		color: var(--primary);
		width: 3.25rem;
		height: 3.25rem;
		stroke-width: 1.6;
	}
	.keys {
		margin-block: 1rem;
		scale: 1.6;
	}
	@media (prefers-reduced-motion: no-preference) {
		.panel {
			animation: enter 260ms cubic-bezier(0.22, 1, 0.36, 1);
		}
		.backwards {
			--offset: -24px;
		}
		@keyframes enter {
			from {
				opacity: 0;
				transform: translateX(var(--offset, 24px));
			}
		}
	}
</style>
