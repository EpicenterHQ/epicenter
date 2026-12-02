<!--
	The main window's frame: the sidebar, and the strip that shows a take
	under way on any screen but Home, which shows its own. It hands the
	screens the real dictation (`DictationView`), adding what dictation still
	needs, which it reads from the settings, and keeps the floating pill's
	window told.
-->
<script lang="ts">
	import { ConfirmationDialog } from '@epicenter/ui/confirmation-dialog';
	import * as Sidebar from '@epicenter/ui/sidebar';
	import { Toaster } from '@epicenter/ui/sonner';
	import { toastOnError } from '@epicenter/ui/toast-on-error';
	import * as Tooltip from '@epicenter/ui/tooltip';
	import { createQuery, QueryClientProvider } from '@tanstack/svelte-query';
	import { untrack } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { toast } from 'svelte-sonner';
	import { Err, type Result } from 'wellcrafted/result';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { type DictationFailure, dictation } from '#lib/dictation.svelte.ts';
	import { transcriber } from '#lib/data/settings.ts';
	import { type DictationView, type Fix, type Keys, type Need, type Outcome, setDictation } from '#lib/dictation-view.ts';
	import { local, paste, pill, shortcuts } from '#lib/platform/index.ts';
	import type { EndedReason } from '#lib/platform/recorder/recorder.ts';
	import { isMac, shortcutLabel } from '#lib/shortcut.ts';
	import { shortcutHolds } from '#lib/shortcut-holds.svelte.ts';
	import { runQuery } from 'wellcrafted/query';
	import { modelsQueries, pasteQueries, queryClient, settingsQueries } from '#lib/queries.ts';
	import AppSidebar from './AppSidebar.svelte';
	import RecordingBar from './RecordingBar.svelte';

	let { children } = $props();

	/** A toast's button that opens where `fix` points, under the toasts' one label. */
	const openSettings = (fix: Fix | undefined) =>
		fix && { label: 'Open settings', onClick: () => void goto(fix.href) };

	/**
	 * Tell a person a call failed: "Could not <label>", the failure's
	 * message, and a button to where it can be fixed when it carries one.
	 * A call that worked says nothing here.
	 */
	function showAnswer(label: string, result: Result<unknown, { message: string; fix?: Fix }>) {
		if (result.error === null) return;
		const { message, fix } = result.error;
		toast.error(`Could not ${label}`, {
			description: message,
			action: fix && { label: fix.label, onClick: () => void goto(fix.href) },
		});
	}

	/** What each dictation failure was doing, as a person reads it after "Could not". */
	const DOING = {
		RecordingNotStarted: 'start recording',
		ListeningNotStarted: 'start listening',
		RecordingNotFinished: 'finish the recording',
		RecordingNotStopped: 'stop the recording',
		RecordingNotSaved: 'save the recording',
		RecordingNotDeleted: 'throw the recording away',
		OldRecordingsNotDeleted: 'delete old recordings',
		CleanedTextNotSaved: 'save the cleaned-up text',
	} satisfies Record<DictationFailure['name'], string>;

	/** Show a dictation call's answer, titled by the step that failed. */
	function showDictation(result: Result<unknown, DictationFailure>) {
		if (result.error) showAnswer(DOING[result.error.name], result);
	}

	/** Why the microphone ended a take on its own. */
	const ENDED: Record<EndedReason, string> = {
		deviceDisconnected: 'The microphone was disconnected.',
		permissionRevoked: 'Microphone access was turned off.',
		streamFailed: 'The microphone stopped working.',
		storageFailed: 'The disk could not take any more audio.',
	};

	/** Copy a take's original words, the server's own, instead of the cleaned-up text. */
	async function copyOriginal(text: string) {
		const copied = await dictation.copy(text);
		if (copied.error) return showAnswer('copy the original', copied);
		toast.success('Copied the original');
	}

	/**
	 * Tell a person what became of a take after the call that stopped it
	 * returned. A take hands-free started is told only when it fails, as the
	 * pill already says where each phrase went.
	 */
	function showOutcome(outcome: Outcome) {
		if (outcome.kind === 'failed') {
			switch (outcome.reason) {
				// The call that stopped the take, or a notice, already said so.
				case 'notSaved':
					return;
				case 'noTranscriber':
					return toast.info('Recording kept', {
						description: 'Add a transcription server to get text after each recording.',
						action: openSettings(outcome.fix),
					});
				case 'notTranscribed':
					return toast.error('Could not transcribe', {
						description: outcome.why,
						action: openSettings(outcome.fix),
					});
				// The recording is kept either way; a take nobody started by
				// hand does not also interrupt with a message.
				case 'noSpeech':
					if (!outcome.voice) toast.info('No speech was heard');
					return;
				case 'transcriptNotSaved':
					return toast.error('Could not save the transcript', { description: outcome.why });
				case 'notCopied':
					return toast.error('Could not copy the transcript', { description: outcome.why });
				default:
					return outcome.reason satisfies never;
			}
		}
		if (outcome.kind !== 'delivered' && outcome.kind !== 'copiedInstead') return;
		if (outcome.voice) return;
		const done = outcome.kind === 'delivered' && outcome.to === 'cursor' ? 'Pasted' : 'Copied';
		if (outcome.notCleaned)
			return toast.success(`${done} without cleanup`, {
				description: outcome.notCleaned.why,
				action: openSettings(outcome.notCleaned.fix),
			});
		const { original } = outcome;
		toast.success(done, {
			action:
				original === undefined
					? undefined
					: { label: 'Use original', onClick: () => void copyOriginal(original) },
		});
	}

	/** The outcome already told, so one is told once: the one there as the frame opens never is. */
	let toldOutcome = dictation.outcome();
	// Reading the outcome is this effect's only dependency.
	$effect(() => {
		const outcome = dictation.outcome();
		if (outcome === toldOutcome) return;
		toldOutcome = outcome;
		untrack(() => showOutcome(outcome));
	});
	// What no caller waits on: the microphone ending on its own, and work after an answer failing.
	$effect(() =>
		dictation.onNotice((notice) => {
			if (notice.kind === 'failed') return showDictation(Err(notice.error));
			toast.warning(notice.handsFree ? 'Hands-free stopped' : 'Recording stopped', {
				description: `${ENDED[notice.reason]} What was recorded is kept.`,
			});
		}),
	);

	/**
	 * Settings are read into the cache before the first screen, so no page
	 * shows the wrong server or opens a form empty. A file that cannot be
	 * read leaves nothing set, and says so.
	 */
	const settingsRead = runQuery(queryClient, settingsQueries.read()).then((read) => {
		if (read.error) toastOnError(read, 'Could not read your settings');
		else void dictation.forgetOld().then(showDictation);
	});

	const settings = createQuery(() => settingsQueries.read(), () => queryClient);
	const models = createQuery(() => modelsQueries.list(), () => queryClient);
	const SET_UP = { label: 'Set up transcription', href: '/settings/transcription' };
	/** Whether macOS lets a paste land; asked again when the window comes back from System Settings. */
	const pasteAllowed = createQuery(
		() => ({
			...pasteQueries.allowed(),
			enabled: paste.available && settings.data?.['output.paste'] === true,
			refetchOnWindowFocus: 'always' as const,
		}),
		() => queryClient,
	);
	const pasteNeed = $derived<Need[]>(
		settings.data?.['output.paste'] && paste.available && pasteAllowed.data === false
			? [
					{
						id: 'accessibility',
						problem:
							'Paste at the cursor is off: macOS has not allowed it. Text goes to your clipboard instead.',
						fix: { label: 'Allow it', href: '/settings/output' },
					},
				]
			: [],
	);
	/**
	 * What transcription still needs: a server filled in, or the chosen
	 * model downloaded. Nothing until the settings and the models are read,
	 * so no screen flashes a need that is met.
	 */
	const transcriptionNeeds = $derived.by<Need[]>(() => {
		if (!settings.data) return [];
		const chosen = transcriber(settings.data);
		if (chosen?.kind === 'server') return [];
		if (chosen?.kind === 'local' && local.available) {
			if (!models.data || models.data.some((model) => model.id === chosen.model && model.downloaded))
				return [];
			return [
				{
					id: 'model',
					problem: 'The transcription model is not downloaded. Recordings are kept, without text.',
					fix: SET_UP,
				},
			];
		}
		return [
			{
				id: 'server',
				problem: 'No transcription server is set. Recordings are kept, without text.',
				fix: SET_UP,
			},
		];
	});

	/** The shortcuts' keys, as `settings.json` writes them. */
	const toggleKeys = $derived(settings.data?.['shortcut.toggle'] ?? '');
	const holdKeys = $derived(settings.data?.['shortcut.hold'] ?? '');
	const handsFreeKeys = $derived(settings.data?.['shortcut.handsFree'] ?? '');
	/** The shortcuts as a person reads them; one that is off or not held is left out. */
	const keys = $derived<Keys>({
		toggle: shortcuts.available && !shortcutHolds.problem('toggle') ? shortcutLabel(toggleKeys, isMac()) : '',
		hold:
			shortcuts.available && holdKeys && !shortcutHolds.problem('hold')
				? shortcutLabel(holdKeys, isMac())
				: undefined,
	});
	const needs = $derived<Need[]>([...transcriptionNeeds, ...pasteNeed]);
	/** The screens' dictation: each call's failure is shown here, so a screen only calls. */
	const view: DictationView = {
		...dictation,
		needs: () => needs,
		keys: () => keys,
		toggle: () => void dictation.toggle().then(showDictation),
		cancel: () => void dictation.cancel().then(showDictation),
		setHandsFree: (on) => void dictation.setHandsFree(on).then(showDictation),
		show: (href) => void goto(href),
	};
	setDictation(view);

	/**
	 * A narrow window keeps the sidebar folded to its icons, so the page has
	 * the room; a wide one shows it as the person last left it.
	 */
	const wide = new MediaQuery('min-width: 768px');
	let sidebarOpen = $state(true);

	const settingsKnown = $derived(settings.data !== undefined);
	/**
	 * Escape, while a take a person started is recording and the settings
	 * want it; nothing otherwise, so Escape is every other app's the rest
	 * of the time. A hands-free take has no cancel: Stop listening ends it.
	 */
	const cancelKeys = $derived.by(() => {
		const take = dictation.take();
		const cancellable = take.kind === 'recording' && take.trigger !== 'voice';
		return cancellable && settings.data?.['shortcut.escapeCancels'] ? 'Escape' : '';
	});
	// Hold the shortcuts the settings name, and Escape while a take records.
	// Rust leaves alone a shortcut whose keys did not change, so a hold
	// under way keeps its release when Escape comes and goes.
	$effect(() => {
		if (!settingsKnown) return;
		shortcutHolds.paused();
		void shortcutHolds.apply({
			toggle: toggleKeys,
			hold: holdKeys,
			handsFree: handsFreeKeys,
			cancel: cancelKeys,
		});
	});
	$effect(() => shortcuts.onPress((name, down) => void dictation.press(name, down)?.then(showDictation)));

	const pillOn = $derived(settings.data?.['output.pill'] ?? true);
	// The floating pill shows the take from any app and sends back what was
	// pressed. Turned off in the settings, it is told nothing is happening.
	$effect(() => {
		const outcome: Outcome = pillOn ? dictation.outcome() : { kind: 'none' };
		pill.publish({
			take: pillOn ? dictation.take() : { kind: 'idle' },
			outcome,
			level: dictation.level(),
			silent: dictation.silent(),
			handsFree: pillOn ? dictation.handsFree() : { kind: 'off' },
			keys,
			cleaning: outcome.kind === 'transcribing' && dictation.isCleaning(outcome.id),
		});
	});
	$effect(() =>
		pill.onAction((action) => {
			if (action.kind === 'toggle') view.toggle();
			else if (action.kind === 'cancel') view.cancel();
			else if (action.kind === 'dismiss') view.dismiss();
			else if (action.kind === 'setHandsFree') view.setHandsFree(action.on);
			else view.show(action.href);
		}),
	);
</script>

<QueryClientProvider client={queryClient}>
	<Tooltip.Provider>
		{#await settingsRead then}
			<!--
				The frame is pinned to the window's edges, so it is exactly the
				window whatever a viewport unit says, and the document under it
				has nothing to scroll. Each page scrolls inside the inset, which
				is the window's one `<main>`.
			-->
			<Sidebar.Provider
				class="fixed inset-0 min-h-0"
				bind:open={() => wide.current && sidebarOpen, (open) => (sidebarOpen = open)}
			>
				<AppSidebar />
				<Sidebar.Inset class="min-h-0">
					{#if page.url.pathname !== '/' && dictation.take().kind !== 'idle'}
						<RecordingBar />
					{/if}
					{@render children()}
				</Sidebar.Inset>
			</Sidebar.Provider>
		{/await}
	</Tooltip.Provider>
</QueryClientProvider>

<ConfirmationDialog />
<Toaster offset={16} closeButton />
