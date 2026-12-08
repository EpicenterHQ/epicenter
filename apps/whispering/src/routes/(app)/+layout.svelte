<!--
	The main window's frame: the sidebar, and the strip that shows a recording
	under way on any screen but Home, which shows its own. It hands the
	screens the real dictation (`DictationView`), adding what dictation still
	needs, as Rust lists it, and `perform` for window actions. It follows
	the link when the pill is clicked. It is a view: the pill, the global
	shortcuts and the `whispering` command are Rust's to answer, and need
	nothing from this page. It toasts only what a person
	clicked here; what became of a recording is never a toast.
-->
<script lang="ts">
	import { ConfirmationDialog } from '#lib/components/ui/confirmation-dialog/index.ts';
	import * as Sidebar from '#lib/components/ui/sidebar/index.ts';
	import { Toaster } from '#lib/components/ui/sonner/index.ts';
	import { toastOnError } from '#lib/components/ui/toast-on-error/index.ts';
	import * as Tooltip from '#lib/components/ui/tooltip/index.ts';
	import { createQuery, QueryClientProvider } from '@tanstack/svelte-query';
	import { listen } from '@tauri-apps/api/event';
	import { MediaQuery } from 'svelte/reactivity';
	import { toast } from 'svelte-sonner';
	import { goto, onNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { type WindowActionName, windowActions } from '#lib/actions.ts';
	import { dictation } from '#lib/dictation.svelte.ts';
	import { type DictationView, setDictation } from '#lib/dictation-view.ts';
	import { MAIN_NAVIGATE, RECORDINGS_CHANGED, type RecordingChanged } from '#lib/bindings.gen.ts';
	import { showFailure } from '#lib/result.ts';
	import { isMac, shortcutLabel } from '#lib/shortcut.ts';
	import { runQuery } from 'wellcrafted/query';
	import {
		needsQueries,
		queryClient,
		recordingsQueries,
		settingsQueries,
	} from '#lib/queries.ts';
	import AppSidebar from './AppSidebar.svelte';
	import CommandPalette from './CommandPalette.svelte';
	import RecordingBar from './RecordingBar.svelte';
	import ResultAlert from './ResultAlert.svelte';

	let { children } = $props();

	/** Development only: every state a recording can show, at `/?states`. A release build drops the import. */
	const loadStates = import.meta.env.DEV ? () => import('./States.svelte') : undefined;

	/**
	 * Run the window action `name`. A press's failure is already on the
	 * microphone, which the pill and this window show, so only the copy,
	 * which a person asks for here in the palette, gets a toast.
	 */
	async function perform(name: WindowActionName) {
		if (name !== 'copy-latest') return void (await windowActions[name]());
		const { error } = await windowActions[name]();
		if (error) toast.error('Could not copy the latest transcript', { description: error });
		else toast.success('Copied');
	}

	/**
	 * Settings are read into the cache before the first screen, so no page
	 * shows the wrong server or opens a form empty. A file that cannot be
	 * read leaves nothing set, and says so. Rust deletes the recordings older
	 * than they keep at launch, and Storage when fewer days are chosen.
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
	/**
	 * What dictation still needs, as Rust lists it. Nothing until it has
	 * answered, so no screen flashes a need that is met.
	 */
	const needs = createQuery(() => needsQueries.list(), () => queryClient);
	/** The shortcut as a person reads it; empty when it is off or not held. */
	const shortcut = $derived(
		needs.data?.some((need) => need.need === 'shortcut')
			? ''
			: shortcutLabel(settings.data?.['shortcut.toggle'] ?? '', isMac()),
	);
	const view: DictationView = {
		microphone: dictation.microphone,
		perform: (name) => void perform(name),
		needs: () => needs.data ?? [],
		shortcut: () => shortcut,
	};
	setDictation(view);

	/**
	 * A narrow window keeps the sidebar folded to its icons, so the page has
	 * the room; a wide one shows it as the person last left it.
	 */
	const wide = new MediaQuery('min-width: 768px');
	let sidebarOpen = $state(true);

	/**
	 * The last press's failure, when it left no recording to show it on: why
	 * the microphone is idle. A recording's own result is on its row.
	 */
	const unrecorded = $derived.by(() => {
		const microphone = dictation.microphone();
		return microphone.kind === 'idle' ? microphone.failure : undefined;
	});

	/**
	 * A change of page is a view transition. What both pages hold (the page's
	 * name, and a recording Home and Recordings both list) moves to its new place,
	 * and the rest cross-fades; `app.css` keeps it short, because the window
	 * takes no clicks while it runs. A new `?id=` or hash on the same page
	 * changes in place, and so does arriving at a section (`/settings#microphone`),
	 * which is already a scroll; so does every page for a webview without the
	 * API or a person who asks for less motion.
	 *
	 * The page is applied only once the old one is captured, a frame later.
	 * A navigation that does not animate still waits for that capture, or a
	 * Back in that frame would be applied first and then covered by the page
	 * it left. That holds while SvelteKit applies a page straight after
	 * `onNavigate`, so turning on its fork preloads would undo it. A
	 * navigation that is overtaken rejects `complete`; the transition then
	 * shows where the window ended up rather than failing.
	 */
	const reduceMotion = new MediaQuery('prefers-reduced-motion: reduce');
	let capturing: Promise<void> | undefined;
	onNavigate((navigation) => {
		const { from, to } = navigation;
		if (
			!document.startViewTransition ||
			reduceMotion.current ||
			!to ||
			to.url.hash ||
			to.url.pathname === from?.url.pathname
		) {
			return capturing;
		}
		capturing = new Promise((resolve) => {
			const transition = document.startViewTransition(async () => {
				resolve();
				await navigation.complete.catch(() => {});
			});
			// WebKit has left the window blank when it could not take a picture;
			// then the page is shown without the animation.
			void transition.ready.catch(() => transition.skipTransition());
		});
		return capturing;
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
					{#if page.url.pathname !== '/' && dictation.microphone().kind !== 'idle'}
						<RecordingBar />
					{/if}
					<!-- A press that made no recording has no row to say why, so every screen says it here. -->
					{#if unrecorded}
						<ResultAlert
							shown={showFailure(unrecorded)}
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
