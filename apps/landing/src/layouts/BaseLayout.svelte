<script lang="ts">
	import '@fontsource-variable/geist/wght.css';
	import '@fontsource-variable/geist-mono/wght.css';
	import '../styles/site.css';

	import type { Snippet } from 'svelte';

	import Metadata, {
		type Props as MetadataProps,
	} from '../components/Metadata.svelte';
	import SiteFooter from '../components/SiteFooter.svelte';
	import SiteHeader from '../components/SiteHeader.svelte';

	let {
		title,
		description,
		indexed = true,
		developer = false,
		children,
	}: MetadataProps & { children: Snippet } = $props();
</script>

<Metadata {title} {description} {indexed} {developer} />

<svelte:head>
	<script>
		// The server chooses the opening palette. A change lasts for this visit.
		const root = document.documentElement;
		root.classList.add('js');
		document.addEventListener('DOMContentLoaded', () => {
			const toggle = document.querySelector('[data-theme-toggle]');
			const color = document.querySelector('meta[name="theme-color"]');
			function syncTheme() {
				const dark = root.classList.contains('dark');
				toggle.setAttribute('aria-pressed', String(dark));
				color.content = dark ? '#000000' : '#ffffff';
			}
			syncTheme();
			toggle.addEventListener('click', () => {
				root.classList.toggle('dark');
				syncTheme();
			});
		});
	</script>
</svelte:head>

<SiteHeader {developer} />
{@render children()}
<SiteFooter {developer} />
