<script lang="ts">
	import { goto } from '$app/navigation';
	import {
		type Command,
		type IdentifiedCommand,
		Palette,
		useCommands,
	} from '@epicenter/ui';

	import { recordingCommands } from '#lib/actions.ts';
	import { commands as native } from '#lib/bindings.gen.ts';
	import { getDictation } from '#lib/dictation-view.ts';
	import { copies } from '#lib/feedback.ts';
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
	const pages = [...MAIN_PAGES, ...DEV_PAGES].map(({ label, href }) => ({
		id: href,
		label,
		run: () => goto(href),
	}));
	const settings = SETTINGS_SECTIONS.map(({ id, label }) => ({
		id: sectionHref(id),
		label:
			id === 'dictation'
				? 'Dictation · Transcription model and cleanup'
				: label,
		run: () => goto(sectionHref(id)),
	}));

	const dictation = getDictation();
	const recording = $derived.by(() => {
		const { start, stop, cancel } = recordingCommands(
			dictation.microphone(),
			native.microphonePress,
		);
		const actions: IdentifiedCommand[] = [];
		const toggle = start ?? stop;
		if (toggle) {
			const keys = dictation.shortcut();
			actions.push({
				...toggle,
				label: keys ? `${toggle.label} · ${keys}` : toggle.label,
				disabled:
					!!start &&
					dictation.needs().some(({ need }) => need === 'microphone'),
			});
		}
		if (cancel) actions.push(cancel);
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
	// Rust owns the global recording shortcut and Escape while listening.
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
