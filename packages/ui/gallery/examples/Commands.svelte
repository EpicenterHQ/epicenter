<script lang="ts">
	import {
		Button,
		CommandTrigger,
		createRovingFocus,
		KeyboardGuide,
		Palette,
		Shortcut,
		Spinner,
		useCommands,
	} from '@epicenter/ui';

	let open = $state(false);
	let selected = $state('Launch notes');
	let loading = $state(false);
	const show = {
		label: 'Quick Open',
		shortcut: 'mod+k',
		run: () => {
			open = true;
		},
	};
	const home = {
		id: 'home',
		label: 'Go home',
		shortcut: 'h',
		run: () => {
			selected = 'Launch notes';
		},
	};
	const focus = createRovingFocus();
	const groups = [
		{ label: 'Navigation', commands: [home] },
		{
			label: 'Documents',
			commands: ['Launch notes', 'Transcript review', 'Interview outline'].map(
				(label) => ({
					id: label,
					label,
					run: async () => {
						loading = true;
						await new Promise((resolve) => setTimeout(resolve, 400));
						selected = label;
						loading = false;
					},
				}),
			),
		},
	];
	useCommands(() => [show, home]);
</script>

<div class="grid gap-4">
	<div class="flex flex-wrap items-center gap-2">
		<Button variant="outline" command={show} />
		<Button variant="ghost" command={home} />
	</div>
	<div class="grid gap-1" {@attach focus.container}>
		{#each groups[1]!.commands as command (command.id)}
			<CommandTrigger
				{command}
				{@attach focus.item(command.id)}
				class="hover:bg-muted rounded-md p-2 text-left"
			>
				{command.label}
			</CommandTrigger>
		{/each}
	</div>
	{#if loading}<Spinner />{:else}<p role="status">Reading {selected}</p>{/if}
</div>
<p class="type-meta mt-4">
	Press <Shortcut keys="h" /> to return to Launch notes.
</p>
<KeyboardGuide>{#snippet children(prefix)}{prefix}…{/snippet}</KeyboardGuide>
<Palette {groups} bind:open />
