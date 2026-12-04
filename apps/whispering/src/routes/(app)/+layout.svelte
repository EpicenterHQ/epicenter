<!--
	The main window's frame: the sidebar, and the strip that shows a take
	under way on any screen but Home, which shows its own. It hands the
	screens the real dictation (`DictationView`), adding what dictation still
	needs from the settings and `perform` for window actions. It says what
	each global shortcut does, keeps the floating
	pill's window told, and runs what the pill sends back. It also answers
	the `whispering` command's calls, through the same runner. It toasts
	only what a person clicked here; what became of a take is never a toast.
-->
<script lang="ts">
	import { ConfirmationDialog } from '@epicenter/ui/confirmation-dialog';
	import * as Sidebar from '@epicenter/ui/sidebar';
	import { Toaster } from '@epicenter/ui/sonner';
	import { toastOnError } from '@epicenter/ui/toast-on-error';
	import * as Tooltip from '@epicenter/ui/tooltip';
	import { createQuery, QueryClientProvider } from '@tanstack/svelte-query';
	import { listen } from '@tauri-apps/api/event';
	import { MediaQuery } from 'svelte/reactivity';
	import { toast } from 'svelte-sonner';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { createActions, type WindowActionName } from '#lib/actions.ts';
	import { dictation } from '#lib/dictation.svelte.ts';
	import { type DictationView, type Keys, type Need, setDictation } from '#lib/dictation-view.ts';
	import { RECORDINGS_CHANGED, type RecordingChanged } from '#lib/platform/bindings.gen.ts';
	import { outside } from '#lib/platform/outside.ts';
	import { pill } from '#lib/platform/pill.ts';
	import { shortcuts, type ShortcutName } from '#lib/platform/shortcuts.ts';
	import { createRun } from '#lib/run.ts';
	import { type Outcome, SERVER_SETTINGS, showOutcome } from '#lib/take-result.ts';
	import { isMac, shortcutLabel } from '#lib/shortcut.ts';
	import { shortcutHolds } from '#lib/shortcut-holds.svelte.ts';
	import { runMutation, runQuery } from 'wellcrafted/query';
	import {
		modelsQueries,
		pasteQueries,
		queryClient,
		recordingsMutations,
		recordingsQueries,
		settingsQueries,
	} from '#lib/queries.ts';
	import AppSidebar from './AppSidebar.svelte';
	import CommandPalette from './CommandPalette.svelte';
	import RecordingBar from './RecordingBar.svelte';
	import ResultAlert from './ResultAlert.svelte';

	let { children } = $props();

	/** Development only: every state a take can show, at `/?states`. A release build drops the import. */
	const loadStates = import.meta.env.DEV ? () => import('./States.svelte') : undefined;

	const actions = createActions(dictation);
	const { run, call } = createRun(actions);

	/**
	 * Run the window action `name`. A take's failure is already its outcome,
	 * which the pill and this window show, so only the copy, which a person
	 * asks for here in the palette, gets a toast.
	 */
	async function perform(name: WindowActionName) {
		const { error } = await run(name);
		if (name !== 'copy-latest') return;
		if (error) toast.error('Could not copy the latest transcript', { description: error.message });
		else toast.success('Copied');
	}

	/** Why the recordings older than the settings keep are still here, when deleting them failed. */
	let oldNotDeleted = $state<string>();

	/**
	 * Settings are read into the cache before the first screen, so no page
	 * shows the wrong server or opens a form empty. A file that cannot be
	 * read leaves nothing set, and says so. Once they are read, Rust deletes
	 * the recordings older than they keep; it does so again after each
	 * recording it finishes.
	 */
	const settingsRead = runQuery(queryClient, settingsQueries.read()).then(async (read) => {
		if (read.error) return toastOnError(read, 'Could not read your settings');
		const keepDays = read.data['recordings.keepDays'];
		if (keepDays === null) return;
		const deleted = await runMutation(queryClient, recordingsMutations.deleteOlderThan, { keepDays });
		oldNotDeleted = deleted.error?.message;
	});

	// The worker writes a note at each step and says which; the list is read
	// again, and every screen and the pill show what the note says now.
	$effect(() => {
		const listening = listen<RecordingChanged>(RECORDINGS_CHANGED, () =>
			queryClient.invalidateQueries({ queryKey: recordingsQueries.list.key }),
		);
		return () => void listening.then((stop) => stop());
	});
	const recordings = createQuery(() => recordingsQueries.list(), () => queryClient);

	const settings = createQuery(() => settingsQueries.read(), () => queryClient);
	const transcriber = createQuery(() => settingsQueries.transcriber(), () => queryClient);
	const models = createQuery(() => modelsQueries.list(), () => queryClient);
	/** Whether macOS lets a paste land; asked again when the window comes back from System Settings. */
	const pasteAllowed = createQuery(
		() => ({
			...pasteQueries.allowed(),
			enabled: settings.data?.['output.paste'] === true,
			refetchOnWindowFocus: 'always' as const,
		}),
		() => queryClient,
	);
	const pasteNeed = $derived<Need[]>(
		settings.data?.['output.paste'] && pasteAllowed.data === false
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
		const chosen = transcriber.data;
		if (chosen === undefined) return [];
		if (chosen?.kind === 'server') return [];
		if (chosen?.kind === 'local') {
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
	/** The shortcuts as a person reads them; one that is off or not held is left out. */
	const keys = $derived<Keys>({
		toggle: !shortcutHolds.problem('toggle') ? shortcutLabel(toggleKeys, isMac()) : '',
		hold:
			holdKeys && !shortcutHolds.problem('hold')
				? shortcutLabel(holdKeys, isMac())
				: undefined,
	});
	/** Old recordings the settings no longer keep, when deleting them failed. */
	const storageNeed = $derived.by<Need[]>(() => {
		const why = oldNotDeleted;
		return why === undefined
			? []
			: [
					{
						id: 'storage',
						problem: `Old recordings could not be deleted: ${why}`,
						fix: { label: 'Open storage settings', href: '/settings/storage' },
					},
				];
	});
	const needs = $derived<Need[]>([...transcriptionNeeds, ...pasteNeed, ...storageNeed]);
	const view: DictationView = {
		...dictation,
		perform: (name) => void perform(name),
		needs: () => needs,
		keys: () => keys,
	};
	setDictation(view);

	/**
	 * A narrow window keeps the sidebar folded to its icons, so the page has
	 * the room; a wide one shows it as the person last left it.
	 */
	const wide = new MediaQuery('min-width: 768px');
	let sidebarOpen = $state(true);

	const settingsKnown = $derived(settings.data !== undefined);
	/** Hold Escape only while a take records and the setting is on. */
	const cancelKeys = $derived(
		dictation.take().kind === 'recording' && settings.data?.['shortcut.escapeCancels']
			? 'Escape'
			: '',
	);
	// Hold the shortcuts the settings name, and Escape while a take records.
	// Rust leaves alone a shortcut whose keys did not change, so a hold
	// under way keeps its release when Escape comes and goes.
	$effect(() => {
		if (!settingsKnown) return;
		shortcutHolds.paused();
		void shortcutHolds.apply({
			toggle: toggleKeys,
			hold: holdKeys,
			cancel: cancelKeys,
		});
	});
	/** What each global shortcut runs as it goes down; hold-to-talk is apart, since it needs the key coming up too. */
	const SHORTCUT = {
		toggle: 'toggle-recording',
		cancel: 'cancel-recording',
	} satisfies Record<Exclude<ShortcutName, 'hold'>, WindowActionName>;
	$effect(() =>
		shortcuts.onPress((name, down) => {
			if (name === 'hold') return void dictation.hold(down);
			if (down) void perform(SHORTCUT[name]);
		}),
	);

	// A call from outside runs through the same runner as a click, and its
	// caller reads the answer. Listening lasts as long as
	// this page, so nothing here stops it.
	outside.listen(call, (why) =>
		toast.error('The whispering command cannot reach this app', { description: why }),
	);

	/**
	 * What became of the latest take this session: what its recording's note
	 * says, or what a try at transcribing it again came to when the note does
	 * not say it, or the failure of a take that made no recording. A
	 * recording from before this session is never the latest, so the pill
	 * never shows yesterday's result at launch.
	 */
	const outcome = $derived.by<Outcome | undefined>(() => {
		const latest = dictation.latest();
		if (latest?.id === undefined) return latest;
		const note = recordings.data?.find((recording) => recording.id === latest.id)?.note;
		const recording = latest.tried ?? note;
		return recording && { id: latest.id, recording };
	});
	/** The latest take's failure, when it made no recording. */
	const unrecorded = $derived(
		dictation.take().kind === 'idle' && outcome?.id === undefined ? outcome : undefined,
	);

	const pillOn = $derived(settings.data?.['output.pill'] ?? true);
	// The floating pill shows the take from any app and sends back what was
	// pressed. Turned off in the settings, it is told nothing is happening,
	// and a take's result is in this window alone.
	$effect(() => {
		pill.publish({
			take: pillOn ? dictation.take() : { kind: 'idle' },
			outcome: pillOn ? outcome : undefined,
			level: dictation.level(),
			silent: dictation.silent(),
		});
	});
	$effect(() =>
		pill.onAction((action) => {
			if (action.kind === 'run') void perform(action.name);
			else void goto(action.href);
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
					<!-- A take that made no recording has no row to say why, so every screen says it here. -->
					{#if unrecorded}
						<ResultAlert
							shown={showOutcome(unrecorded)}
							ondismiss={() => dictation.dismiss()}
							banner
						/>
					{/if}
					{#if loadStates && page.url.searchParams.has('states')}
						{#await loadStates() then states}<states.default />{/await}
					{:else}
						{@render children()}
					{/if}
				</Sidebar.Inset>
			</Sidebar.Provider>
		{/await}
	</Tooltip.Provider>
</QueryClientProvider>

<ConfirmationDialog />
<CommandPalette settings={settings.data} />
<Toaster offset={16} closeButton />
