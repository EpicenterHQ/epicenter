<script lang="ts">
	import { ArrowUpRight, Moon, Sun } from '@lucide/svelte';

	import Brand from './Brand.svelte';

	let { developer }: { developer: boolean } = $props();
</script>

<a class="skip" href="#main">Skip to content</a>
<header class="wrap">
	<Brand {developer} size={28} />
	<nav aria-label="Main navigation">
		<a class="wide" href={developer ? '#ways' : 'https://epicenter.md/#ways'}
			>How it works</a
		>
		<a
			class="wide"
			href={developer ? '#tonight' : 'https://epicenter.md/#tonight'}
			>Set it up</a
		>
		<a href="https://github.com/EpicenterHQ/epicenter"
			>GitHub <ArrowUpRight size={14} aria-hidden="true" /></a
		>
		<button
			type="button"
			data-theme-toggle
			aria-label="Dark mode"
			aria-pressed="false"
		>
			<Moon size={17} aria-hidden="true" class="moon" />
			<Sun size={17} aria-hidden="true" class="sun" />
		</button>
	</nav>
</header>

<style>
	.skip {
		position: absolute;
		top: 8px;
		left: 12px;
		z-index: 2;
		padding: 8px 12px;
		border-radius: 12px;
		background: var(--foreground);
		color: var(--background);
		transform: translateY(-200%);
	}
	.skip:focus {
		transform: none;
	}
	header {
		display: flex;
		flex: none;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px 12px;
		min-height: var(--header-height);
	}
	nav {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 24px;
		color: var(--muted-foreground);
		font-size: 14px;
	}
	nav a {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	nav a:hover {
		color: var(--foreground);
	}
	button {
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		margin: -12px -12px -12px -8px;
		border-radius: 22px;
		color: var(--foreground);
		cursor: pointer;
	}
	/* Flat: a footprint on hover; pressed, it sinks 2 into a hollow and the icon rides down. */
	button:hover {
		background: var(--muted);
	}
	button:active {
		background: var(--well);
		box-shadow: inset 0 2px 0 var(--edge);
	}
	button:active :global(svg) {
		translate: 0 2px;
	}
	:global(html:not(.js)) button,
	button :global(.sun),
	:global(.dark) button :global(.moon) {
		display: none;
	}
	:global(.dark) button :global(.sun) {
		display: block;
	}
	@media (max-width: 760px) {
		nav {
			column-gap: 16px;
		}
		nav .wide {
			display: none;
		}
	}
	@media (max-width: 380px) {
		nav {
			column-gap: 12px;
		}
	}
</style>
