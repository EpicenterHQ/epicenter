<script lang="ts">
	import { goto } from '$app/navigation';
	import {
		type Command,
		type IdentifiedCommand,
		Palette,
		useCommands,
	} from '@epicenter/ui';

	import { recordingCommands } from '#lib/actions.ts';
	import { getDictation } from '#lib/dictation-view.ts';
	import { copies } from '#lib/feedback.ts';
	import { recordings } from '#lib/recordings.ts';
	import { sectionHref, SETTINGS_SECTIONS } from '#lib/settings-sections.ts';

	import { DEV_PAGES, MAIN_PAGES } from './navigation';

	let {
		local = [],
		shortcuts = [],
		onopening,
	}: {
		local?: IdentifiedCommand[];
		shortcuts?: Command[];
		onopening?: () => void;
	} = $props();

	// Whispering uses SvelteKit paths, not the kit's hash router.
	const pages = [...MAIN_PAGES, ...(recordings.desktop ? DEV_PAGES : [])].map(
		({ label, href }) => ({
			id: href,
			label,
			run: () => goto(href),
		}),
	);
	const settings = SETTINGS_SECTIONS.map(({ id, label }) => ({
		id: sectionHref(id),
		label:
			recordings.desktop && id === 'dictation'
				? 'Dictation · Transcription model and cleanup'
				: label,
		run: () => goto(sectionHref(id)),
	}));

	const dictation = getDictation();
	const recording = $derived.by(() => {
		const { start, stop, cancel } = recordingCommands(
			dictation.microphone(),
			dictation.press,
		);
		const actions: IdentifiedCommand[] = [];
		const action = start ?? stop;
		if (action) {
			const keys = dictation.shortcut();
			actions.push({
				...action,
				label: keys ? `${action.label} · ${keys}` : action.label,
				disabled:
					!!start &&
					dictation.needs().some(({ need }) => need === 'microphone'),
			});
		}
		if (cancel) {
			const keys = dictation.cancelShortcut();
			actions.push({
				...cancel,
				label: keys ? `${cancel.label} · ${keys}` : cancel.label,
			});
		}
		actions.push(copies.latest);
		return actions;
	});
	const groups = $derived([
		{ label: 'History', commands: local },
		{ label: 'Recording', commands: recording },
		{ label: 'Pages', commands: pages },
		{ label: 'Settings', commands: settings },
	]);

	let open = $state(false);
	// Rust owns the global recording shortcut and the cancel shortcut while listening.
	useCommands(() => [
		{
			label: 'Search pages and commands',
			shortcut: 'mod+k',
			run: () => {
				onopening?.();
				open = true;
			},
		},
		...shortcuts,
	]);
</script>

<Palette {groups} bind:open />
