<script lang="ts">
	// Five small apps in one window, each with three faces: the app, its code and its files.
	// Every face is drawn here at build time, so the page reads with JavaScript off;
	// the script redraws an app after each press.
	import type { Snippet } from 'svelte';

	import { code } from '../launcher/code';
	import { app, APP_NAMES, APPS, files, foot, initial } from '../launcher/demo';
	import launcherScript from '../launcher/page.ts?client';

	let { children }: { children: Snippet } = $props();

	const s = initial();
	const tileName = {
		tasks: 'Tasks',
		notes: 'Notes',
		capture: 'Capture',
		reading: 'Reading',
		habits: 'Habits',
	};
	const faces = ['app', 'code', 'files'] as const;
	const panes = APP_NAMES.flatMap((name) => [
		{ name, face: 'app', html: app[name](s) },
		{ name, face: 'code', html: code[name].face },
		{ name, face: 'files', html: files(name, s) },
	]);
</script>

<svelte:head>
	<script type="module" src={launcherScript}></script>
</svelte:head>

<div class="hero-frame">
	{@render children()}
	<section id="apps" class="wrap launcher" aria-labelledby="launcher-label">
		<h2 class="launcher-label" id="launcher-label">
			Try an app. See its code and the files it writes.
		</h2>
		<!-- A fieldset would bring a form's frame to five app icons. -->
		<div class="dock" role="group" aria-label="Open an app" data-arrows>
			{#each APP_NAMES as name}
				<button
					type="button"
					class="tile"
					data-open={name}
					aria-pressed={name === 'tasks' ? 'true' : 'false'}
				>
					<img
						class="icon"
						src={`/apps/${name}.svg`}
						alt=""
						width="56"
						height="56"
					/>
					<span class="tile-name">{tileName[name]}</span>
					<span class="tile-lines">{code[name].total} lines</span>
				</button>
			{/each}
		</div>
	</section>
</div>
<section class="wrap demo" aria-label="Interactive sample apps">
	<div class="win" data-skin="tasks">
		<div class="win-bar">
			<span class="win-where mono">127.0.0.1:4747/apps/tasks/</span>
			<div
				class="groove"
				role="radiogroup"
				aria-label="What to show"
				data-arrows
			>
				{#each faces as face}
					<!-- This segmented button group implements radio keyboard navigation. -->
					<button
						type="button"
						class="groove-option"
						role="radio"
						aria-checked={face === 'app'}
						tabindex={face === 'app' ? 0 : -1}
						data-state={face === 'app' ? 'on' : 'off'}
						data-face={face}
					>
						{face.charAt(0).toUpperCase() + face.slice(1)}
					</button>
				{/each}
			</div>
		</div>
		<div class="win-body">
			{#each panes as pane}
				<section
					class="pane"
					data-app={pane.name}
					data-face={pane.face}
					aria-label={`${APPS[pane.name].name}: ${pane.face}`}
					hidden={!(pane.name === 'tasks' && pane.face === 'app')}
				>
					{@html pane.html}
				</section>
			{/each}
		</div>
		<div class="win-foot">
			<span data-foot aria-live="polite">{@html foot('tasks', s)}</span>
			<button type="button" class="btn flat flat-tint" data-see>
				See the files
			</button>
		</div>
	</div>
</section>
