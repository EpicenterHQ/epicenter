<script lang="ts">
	import '@fontsource-variable/geist/wght.css';
	import '../styles/street.css';

	import { ArrowRight } from '@lucide/svelte';

	import Metadata from '../components/Metadata.svelte';
	import Street from '../components/Street.svelte';
</script>

<Metadata
	title="Epicenter | Your software, made to your taste"
	description="A home for your personal software. Build and run apps on a computer you control, with files you can keep for a lifetime."
/>

<svelte:head>
	<script>
		if (
			['#ways', '#tonight', '#agent', '#limits', '#apps'].includes(
				location.hash,
			)
		)
			location.replace('/developers/' + location.hash);
	</script>
</svelte:head>

<Street />
<nav aria-label="Main navigation">
	<a class="dev" href="https://epicenter.md/">Developers ↗</a>
</nav>
<header id="top">
	<div class="in">
		<div class="wordmark">
			<strong
				><img
					src="/favicon.svg"
					width="32"
					height="32"
					alt=""
				/>Epicenter</strong
			>
		</div>
		<h1>Your software,<br />made to <br />your taste.</h1>
		<a href="#one"
			>What makes software personal?<ArrowRight
				aria-hidden="true"
				strokeWidth={1.5}
			/></a
		>
	</div>
</header>
<main>
	<section class="scene" id="one">
		<div>
			<h2>An audience of one</h2>
			<p>
				We’ve spent decades building extraordinary software for millions of
				people.
			</p>
			<p>What happens when we can build extraordinary software for one?</p>
		</div>
	</section>
	<section class="scene" id="home">
		<div>
			<h2>A computer of your own</h2>
			<p>Somewhere in your home is a computer you trust.</p>
			<p>
				It holds your photographs, your writing, your recordings, your life’s
				work.
			</p>
		</div>
	</section>
	<section class="scene" id="lifetime">
		<div>
			<h2>Software for a lifetime</h2>
			<p>
				Some of the most extraordinary software you’ll ever use hasn’t been
				invented yet.
			</p>
			<p>
				What if it could work with everything you’ve spent your life creating?
			</p>
		</div>
	</section>
	<section id="refrain" aria-label="Six meanings of personal software">
		<div class="held">
			<h2>
				Software
				<span class="lines"
					><span>made for you.</span><span>you can make yourself.</span><span
						>that belongs to you.</span
					><span>that understands you.</span><span>you can change.</span><span
						>that grows with you.</span
					></span
				>
			</h2>
		</div>
	</section>
	<div class="end">
		<div class="in">
			<h2>A home for your<br />personal software.</h2>
			<p>
				Epicenter is an open-source project that lets you build and run personal
				apps on a computer you control. Your apps can work with the same files.
				You can take those files with you.
			</p>
			<a href="https://epicenter.md/"
				>Build personal software<ArrowRight
					aria-hidden="true"
					strokeWidth={1.5}
				/></a
			>
		</div>
	</div>
</main>
<footer>
	Epicenter Labs<a href="https://epicenter.md/">Developer preview ↗</a>
	<a rel="external" href="https://epicenter.so/ui/">Epicenter UI ↗</a><a
		href="#top">Back to the street ↑</a
	>
</footer>
