<!--
	The main window's frame: the sidebar, and the strip that shows a take
	under way on any screen but Home, which shows its own. It hands the
	screens the real dictation (`DictationView`), adding what dictation still
	needs from the settings and `perform` for window actions. It names the
	global shortcuts for Rust to hold and follows the link when the pill is
	clicked. It is a view: the pill and the `whispering` command are Rust's
	to answer, and need nothing from this page. It toasts only what a person
	clicked here; what became of a take is never a toast.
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
	import { type WindowActionName, windowActions } from '#lib/actions.ts';
	import { dictation } from '#lib/dictation.svelte.ts';
	import { type DictationView, type Keys, type Need, setDictation } from '#lib/dictation-view.ts';
	import { MAIN_NAVIGATE, RECORDINGS_CHANGED, type RecordingChanged } from '#lib/bindings.gen.ts';
	import { SERVER_SETTINGS, showOutcome } from '#lib/take-result.ts';
	import { isMac, shortcutLabel } from '#lib/shortcut.ts';
	import { shortcutHolds } from '#lib/shortcut-holds.svelte.ts';
	import { runQuery } from 'wellcrafted/query';
	import {
		modelsQueries,
		pasteQueries,
		queryClient,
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

	/**
	 * Run the window action `name`. A take's failure is already its outcome,
	 * which the pill and this window show, so only the copy, which a person
	 * asks for here in the palette, gets a toast.
	 */
	async function perform(name: WindowActionName) {
		if (name !== 'copy-latest') {
			await windowActions[name]();
			return;
		}
		const { error } = await windowActions[name]();
		if (error) toast.error('Could not copy the latest transcript', { description: error });
		else toast.success('Copied');
	}

	/**
	 * Settings are read into the cache before the first screen, so no page
	 * shows the wrong server or opens a form empty. A file that cannot be
	 * read leaves nothing set, and says so. Rust deletes the recordings older
	 * than they keep, at launch and after each recording it finishes.
	 */
	const settingsRead = runQuery(queryClient, settingsQueries.read()).then((read) => {
		if (read.error) return toastOnError(read, 'Could not read your settings');
	});

	// The worker writes a note at each step and says which; the list and
	// the folder's size are read again, and every screen shows what the note
	// says now. They are read once more when listening starts, for a change
	// at launch that came before.
	$effect(() => {
		const reread = () => queryClient.invalidateQueries({ queryKey: ['recordings'] });
		const listening = listen<RecordingChanged>(RECORDINGS_CHANGED, reread);
		void listening.then(reread);
		return () => void listening.then((stop) => stop());
	});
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
	const needs = $derived<Need[]>([...transcriptionNeeds, ...pasteNeed]);
	const view: DictationView = {
		take: dictation.take,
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
		dictation.take().kind === 'listening' && settings.data?.['shortcut.escapeCancels']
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

	/**
	 * The latest press's failure, when it left no recording to show it on,
	 * as Rust said it once. A recording's own result is on its row.
	 */
	const unrecorded = $derived.by(() => {
		const outcome = dictation.outcome();
		return dictation.take().kind === 'idle' && outcome?.kind === 'failed' ? outcome : undefined;
	});

	$effect(() => {
		const listening = listen<string>(MAIN_NAVIGATE, ({ payload }) => void goto(payload));
		return () => void listening.then((stop) => stop());
	});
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
