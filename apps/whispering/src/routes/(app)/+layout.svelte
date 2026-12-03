<!--
	The main window's frame: the sidebar, and the strip that shows a take
	under way on any screen but Home, which shows its own. It hands the
	screens the real dictation (`DictationView`), adding what dictation still
	needs from the settings and `perform` for window actions. It says what
	each global shortcut does, keeps the floating
	pill's window told, and runs what the pill sends back. It also answers
	the `whispering` command's calls, through the same runner and with no
	toast.
-->
<script lang="ts">
	import { ConfirmationDialog } from '@epicenter/ui/confirmation-dialog';
	import * as Sidebar from '@epicenter/ui/sidebar';
	import { Toaster } from '@epicenter/ui/sonner';
	import { toastOnError } from '@epicenter/ui/toast-on-error';
	import * as Tooltip from '@epicenter/ui/tooltip';
	import { createQuery, QueryClientProvider } from '@tanstack/svelte-query';
	import { MediaQuery } from 'svelte/reactivity';
	import { onDestroy } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { type CopyLatestFailure, createActions, type WindowActionName } from '#lib/actions.ts';
	import { dictation, SERVER_SETTINGS } from '#lib/dictation.svelte.ts';
	import { transcriber } from '#lib/data/settings.ts';
	import {
		type DictationView,
		type FailedStep,
		type Fix,
		type Keys,
		type Need,
		type Outcome,
		setDictation,
	} from '#lib/dictation-view.ts';
	import { copyText, local, outside, paste, pill, shortcuts } from '#lib/platform/index.ts';
	import type { EndedReason } from '#lib/platform/recorder/recorder.ts';
	import type { ShortcutName } from '#lib/platform/shortcuts/shortcuts.ts';
	import { createRun } from '#lib/run.ts';
	import { isMac, shortcutLabel } from '#lib/shortcut.ts';
	import { shortcutHolds } from '#lib/shortcut-holds.svelte.ts';
	import { runQuery } from 'wellcrafted/query';
	import { modelsQueries, pasteQueries, queryClient, settingsQueries } from '#lib/queries.ts';
	import AppSidebar from './AppSidebar.svelte';
	import CommandPalette from './CommandPalette.svelte';
	import RecordingBar from './RecordingBar.svelte';

	let { children } = $props();

	const fixAction = (fix?: Fix) =>
		fix && { label: fix.label, onClick: () => void goto(fix.href) };

	/** What each failure an action or dictation names was doing, as a person reads it after "Could not". */
	const DOING: Record<string, string> = {
		RecordingNotStarted: 'start recording',
		ListeningNotStarted: 'start listening',
		RecordingNotFinished: 'finish the recording',
		RecordingNotStopped: 'stop the recording',
		RecordingNotSaved: 'save the recording',
		RecordingNotDeleted: 'throw the recording away',
		OldRecordingsNotDeleted: 'delete old recordings',
		CleanedTextNotSaved: 'save the cleaned-up text',
		RecordingsNotRead: 'read your recordings',
		NothingToCopy: 'copy the latest transcript',
		TranscriptNotCopied: 'copy the transcript',
	} satisfies Record<FailedStep | CopyLatestFailure['name'], string>;

	/** Title a failure by its step when Whispering names it. */
	function showFailure(error: { name: string; message: string; fix?: Fix } | null, title?: string) {
		if (error === null) return;
		const doing = DOING[error.name];
		toast.error(doing ? `Could not ${doing}` : title ?? error.name, {
			description: error.message,
			action: fixAction(error.fix),
		});
	}

	const actions = createActions(dictation);
	const { run, call } = createRun(actions);

	/**
	 * Run the window action `name`. Confirm a copy, or title a failure by
	 * the step that failed when Whispering names it and by the action
	 * otherwise.
	 */
	async function perform(name: WindowActionName) {
		const answer = await run(name);
		if (answer.error === null) {
			if (name === 'copy-latest') toast.success('Copied');
			return;
		}
		// The pill sends a name over an event, so one this page lacks is titled by itself.
		showFailure(answer.error, actions[name]?.description ?? name);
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
		const copied = await copyText(text);
		if (copied.error) return showFailure(copied.error, 'Could not copy the original');
		toast.success('Copied the original');
	}

	/** End a reason with a full stop, so another sentence can follow it. */
	const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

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
						action: fixAction(outcome.fix),
					});
				case 'notTranscribed':
					return toast.error('Could not transcribe', {
						description: outcome.why,
						action: fixAction(outcome.fix),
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
		const { original, notCleaned } = outcome;
		const useOriginal = original === undefined
			? undefined
			: { label: 'Use original', onClick: () => void copyOriginal(original) };
		if (outcome.kind === 'copiedInstead') {
			return toast.warning('Copied instead', {
				description: notCleaned
					? `${sentence(outcome.why)} Copied without cleanup. ${notCleaned.why}`
					: outcome.why,
				action: useOriginal ?? fixAction(notCleaned?.fix),
			});
		}
		const done = outcome.to === 'cursor' ? 'Pasted' : 'Copied';
		if (notCleaned)
			return toast.success(`${done} without cleanup`, {
				description: notCleaned.why,
				action: fixAction(notCleaned.fix),
			});
		toast.success(done, { action: useOriginal });
	}

	// Subscribed during setup, so no notice lands before the layout listens.
	onDestroy(
		dictation.onNotice((notice) => {
			if (notice.kind === 'outcome') return showOutcome(notice.outcome);
			if (notice.kind === 'failed') return showFailure(notice.error);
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
		else void dictation.forgetOld().then(({ error }) => showFailure(error));
	});

	const settings = createQuery(() => settingsQueries.read(), () => queryClient);
	const models = createQuery(() => modelsQueries.list(), () => queryClient);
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
					fix: SERVER_SETTINGS,
				},
			];
		}
		return [
			{
				id: 'server',
				problem: 'No transcription server is set. Recordings are kept, without text.',
				fix: SERVER_SETTINGS,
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
	const view: DictationView = {
		...dictation,
		perform: (name) => void perform(name),
		needs: () => needs,
		keys: () => keys,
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
	/** What each global shortcut runs as it goes down; hold-to-talk is apart, since it needs the key coming up too. */
	const SHORTCUT = {
		toggle: 'toggle-recording',
		cancel: 'cancel-recording',
		handsFree: 'toggle-hands-free',
	} satisfies Record<Exclude<ShortcutName, 'hold'>, WindowActionName>;
	$effect(() =>
		shortcuts.onPress((name, down) => {
			if (name === 'hold') return void dictation.hold(down)?.then(({ error }) => showFailure(error));
			if (down) void perform(SHORTCUT[name]);
		}),
	);

	// A call from outside runs through the same runner as a click, and is
	// never toasted: its caller reads the answer. Listening lasts as long as
	// this page, so nothing here stops it.
	outside.listen(call, (why) =>
		toast.error('The whispering command cannot reach this app', { description: why }),
	);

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
			if (action.kind === 'run') void perform(action.name);
			else if (action.kind === 'dismiss') view.dismiss();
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
<CommandPalette settings={settings.data} />
<Toaster offset={16} closeButton />
