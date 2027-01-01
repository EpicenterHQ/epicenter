<!--
	The main window's frame: the sidebar, and the strip that shows a recording
	under way on any screen but Home, which shows its own. It hands the
	screens the real dictation (`DictationView`), adding what dictation still
	needs, as Rust lists it. It follows
	the link when the pill is clicked. It is a view: the pill, the global
	shortcuts and the `whispering` command are Rust's to answer, and need
	nothing from this page. It toasts only what a person
	clicked here; what became of a recording is never a toast.
-->
<script lang="ts">
	import { beforeNavigate, goto, onNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import {
		Button,
		confirm,
		ConfirmDialog,
		Sidebar,
		Toaster,
	} from '@epicenter/ui';
	import { createQuery, QueryClientProvider } from '@tanstack/svelte-query';
	import { listen } from '@tauri-apps/api/event';
	import { onDestroy } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { query, runQuery } from 'wellcrafted/query';

	import {
		CLOUD_PREFS_CHANGED,
		commands,
		EPICENTER_AUTH_CHANGED,
		type History_Serialize,
		MAIN_NAVIGATE,
		type RecordingChanged_Serialize as RecordingChanged,
		RECORDINGS_CHANGED,
	} from '#lib/bindings.gen.ts';
	import { createCapture } from '#lib/capture.browser.svelte.ts';
	import { type DictationView, setDictation } from '#lib/dictation-view.ts';
	import { dictation } from '#lib/dictation.svelte.ts';
	import { toastOnError } from '#lib/feedback.ts';
	import { app, queryClient } from '#lib/queries.ts';
	import { recordings } from '#lib/recordings.ts';
	import { hasTranscript, showFailure } from '#lib/result.ts';
	import { isMac, shortcutKeys, shortcutLabel } from '#lib/shortcut.ts';

	import AppSidebar from './AppSidebar.svelte';
	import Introduction from './Introduction.svelte';
	import RecordingBar from './RecordingBar.svelte';
	import Recovery from './Recovery.svelte';
	import ResultAlert from './ResultAlert.svelte';

	let { children } = $props();

	/** Development only: every state a recording can show, at `/?states`. A release build drops the import. */
	const loadStates = import.meta.env.DEV
		? () => import('./States.svelte')
		: undefined;

	/**
	 * Settings are read into the cache before the first screen, so no page
	 * shows the wrong server or opens a form empty. A file that cannot be
	 * read leaves nothing set, and says so. Rust deletes the recordings older
	 * than they keep at launch, and Storage when fewer days are chosen.
	 */
	// Decide once on launch. Deleting a recording or revisiting Home must
	// never interrupt this session. A returning user can always skip.
	let automatic = $state(page.url.pathname === '/' && !page.url.search);
	beforeNavigate(() => {
		automatic = false;
	});
	const browser = recordings.desktop ? undefined : recordings;
	const capture =
		browser &&
		createCapture(async (entry, audio) => {
			await browser.save(entry, audio);
			await queryClient.invalidateQueries({ queryKey: ['recordings'] });
		});
	onDestroy(() => {
		capture?.destroy();
		void browser?.close();
	});

	const settingsRead = !recordings.desktop
		? Promise.resolve(false)
		: runQuery(queryClient, query(app.settings.read)).then(
				async ({ data, error }) => {
					toastOnError(error, 'Could not read your settings');
					if (!automatic || data?.['transcription.provider'] !== 'local')
						return false;
					const { data: history } = await runQuery(
						queryClient,
						query(app.recordings.list),
					);
					return (
						!!history &&
						!history.error &&
						!history.unsaved.length &&
						// Interrupted first dictation belongs on Home, ready for manual recovery.
						!history.rows.some(
							(row) => hasTranscript(row) || (row.audio && !row.note),
						) &&
						dictation.microphone().kind === 'idle'
					);
				},
			);

	// Rust says every change to the folders; the list and the folder's size
	// are read again, and every screen shows what the folder says now. They are read once more when listening starts, for a change
	// at launch that came before.
	$effect(() => {
		if (!recordings.desktop) return;
		let queued: ReturnType<typeof setTimeout> | undefined;
		function reread() {
			clearTimeout(queued);
			queued = undefined;
			void queryClient.invalidateQueries({ queryKey: ['recordings'] });
		}
		const listening = listen<RecordingChanged | null>(
			RECORDINGS_CHANGED,
			({ payload }) => {
				// Combine a burst of starts without waiting for a visible window.
				// All other changes refresh immediately. The pill receives every step.
				if (payload?.note.status === 'transcribing' && !payload.unsaved) {
					queued ??= setTimeout(reread, 0);
					return;
				}
				// Retire the superseded row before waiting for disk I/O.
				if (payload?.unsaved) {
					queryClient.setQueriesData<History_Serialize>(
						{ queryKey: app.recordings.list.key },
						(old) =>
							old && {
								...old,
								rows: old.rows.filter((row) => row.id !== payload.id),
							},
					);
				}
				reread();
			},
		);
		void listening.then(reread);
		return () => {
			clearTimeout(queued);
			void listening.then((stop) => stop());
		};
	});
	$effect(() => {
		if (!recordings.desktop) return;
		const refresh = () =>
			queryClient.invalidateQueries({ queryKey: app.epicenter.status.key });
		const listening = listen(EPICENTER_AUTH_CHANGED, refresh);
		void listening.then(refresh);
		return () => void listening.then((stop) => stop());
	});
	$effect(() => {
		if (!recordings.desktop) return;
		const refresh = () =>
			queryClient.invalidateQueries({ queryKey: app.cloudPrefs.snapshot.key });
		const listening = listen(CLOUD_PREFS_CHANGED, refresh);
		void listening.then(refresh);
		return () => void listening.then((stop) => stop());
	});
	const settings = createQuery(
		() => ({ ...query(app.settings.read), enabled: recordings.desktop }),
		() => queryClient,
	);
	/**
	 * What dictation still needs, as Rust lists it. Nothing until it has
	 * answered, so no screen flashes a need that is met.
	 */
	const needs = createQuery(
		() => ({ ...query(app.needs.list), enabled: recordings.desktop }),
		() => queryClient,
	);
	/** The configured shortcut; empty when it is off or not held. */
	const shortcut = $derived(
		needs.data?.some((need) => need.need === 'shortcut')
			? ''
			: (settings.data?.['shortcut.toggle'] ?? ''),
	);
	const view: DictationView = {
		microphone: capture?.microphone ?? dictation.microphone,
		press: capture?.press ?? commands.microphonePress,
		needs: () => needs.data ?? [],
		shortcut: () => shortcutLabel(shortcut, isMac()),
		shortcutKeys: () => shortcutKeys(shortcut, isMac()),
		cancelShortcut: () =>
			shortcutLabel(settings.data?.['shortcut.cancel'] ?? '', isMac()),
	};
	setDictation(view);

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
		if (!recordings.desktop) return;
		const listening = listen<string>(
			MAIN_NAVIGATE,
			({ payload }) => void goto(payload),
		);
		return () => void listening.then((stop) => stop());
	});
</script>

<svelte:window
	onbeforeunload={(event) => {
		if (
			capture &&
			(capture.pending() || capture.microphone().kind !== 'idle')
		) {
			event.preventDefault();
			event.returnValue = true;
		}
	}}
/>

<QueryClientProvider client={queryClient}>
	{#await settingsRead then offerPractice}
		<!--
			The frame is pinned to the window's edges, so it is exactly the
			window whatever a viewport unit says, and the document under it
			has nothing to scroll. Each page scrolls inside the window's one `<main>`.
		-->
		{@const introducing =
			recordings.desktop &&
			page.url.pathname === '/' &&
			(page.url.searchParams.has('intro') || (automatic && offerPractice))}
		<div class="fixed inset-0 min-h-0">
			{#snippet content()}
				<main
					class="bg-background flex min-h-0 flex-1 flex-col overflow-hidden"
				>
					{#if page.url.pathname !== '/' && view.microphone().kind !== 'idle'}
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
					{#if recordings.desktop}
						<Recovery />
					{:else if capture?.error()}
						<div
							class="flex flex-wrap items-center gap-2 border-b p-3 text-sm"
							role="alert"
						>
							<span class="text-destructive">{capture.error()}</span>
							{#if capture.pending()}
								<Button command={{ label: 'Retry save', run: capture.retry }} />
								<Button
									variant="outline"
									command={{ label: 'Download audio', run: capture.download }}
								/>
								<Button
									variant="ghost"
									command={{
										label: 'Discard',
										run: async () => {
											if (
												await confirm({
													title: 'Discard unsaved audio?',
													confirm: 'Discard',
												})
											)
												capture.discard();
										},
									}}
								/>
							{/if}
						</div>
					{/if}
					{#if introducing}
						<Introduction
							onfinish={() => {
								automatic = false;
								if (page.url.searchParams.has('intro'))
									void goto('/', { replace: true });
							}}
						/>
					{:else if recordings.desktop && loadStates && page.url.searchParams.has('states')}
						{#await loadStates() then states}<states.default />{/await}
					{:else}
						{@render children()}
					{/if}
				</main>
			{/snippet}
			{#if introducing}
				<div class="flex h-full">{@render content()}</div>
			{:else}
				<Sidebar label="Whispering" columnFrom={48}>
					{#snippet nav(close)}
						<AppSidebar {close} />
					{/snippet}
					{@render content()}
				</Sidebar>
			{/if}
		</div>
	{/await}
</QueryClientProvider>

<ConfirmDialog />
<Toaster offset={16} closeButton />
