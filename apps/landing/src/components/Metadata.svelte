<script lang="ts">
	import { page } from '$app/state';

	export type Props = {
		title: string;
		description: string;
		/** Search engines list this page. The 404 page turns it off. */
		indexed?: boolean;
		developer?: boolean;
	};

	let {
		title,
		description,
		indexed = true,
		developer = false,
	}: Props = $props();

	const url = $derived(
		developer
			? new URL('https://epicenter.md/')
			: new URL(page.url.pathname, 'https://epicenter.so'),
	);
	const image = $derived(
		new URL(developer ? '/developer-card.png' : '/og.jpg', url),
	);
</script>

<svelte:head>
	<title>{title}</title>
	<meta name="description" content={description} />
	<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
	<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
	<meta name="theme-color" content={developer ? '#000000' : '#081323'} />
	<meta property="og:type" content="website" />
	<meta property="og:site_name" content="Epicenter" />
	<meta property="og:title" content={title} />
	<meta property="og:description" content={description} />
	<meta property="og:image" content={image.href} />
	<meta property="og:image:width" content="1200" />
	<meta property="og:image:height" content="630" />
	<meta
		property="og:image:alt"
		content={developer
			? 'Build the apps you wish existed. Tasks, Notes, Capture, Reading and Habits.'
			: 'Your software, made to your taste. A warmly lit home at dusk.'}
	/>
	<meta name="twitter:card" content="summary_large_image" />
	{#if indexed}
		<meta property="og:url" content={url.href} />
		<link rel="canonical" href={url.href} />
	{:else}
		<meta name="robots" content="noindex" />
	{/if}
</svelte:head>
