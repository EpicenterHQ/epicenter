<script lang="ts">
	import { ArrowUpRight } from '@lucide/svelte';

	import BaseLayout from '../../layouts/BaseLayout.svelte';

	// What this page says describes this release. Change them together.
	const version = '7.11.0';
	const repo = 'https://github.com/EpicenterHQ/epicenter';
</script>

<BaseLayout
	title="Whispering | Epicenter"
	description="Press a shortcut, speak, and get text. Free, open source speech-to-text for your computer."
>
	<main id="main" class="wrap">
		<section class="hero">
			<img
				src="/studio-microphone.png"
				alt=""
				width="96"
				height="96"
				class="mic"
			/>
			<h1 class="display">Press a shortcut. Speak. Get text.</h1>
			<p>
				Whispering is free, open source speech-to-text for your whole computer.
			</p>
			<a class="cta tall" href={`${repo}/releases/tag/v${version}`}
				>Download Whispering <ArrowUpRight size={15} aria-hidden="true" /></a
			>
			<small
				>Version {version} for macOS (Apple silicon), Windows and Linux</small
			>
		</section>

		<div class="cards">
			<section>
				<div>
					<h2>Transcribe on your computer.</h2>
					<p>
						Use Parakeet on any system, or Moonshine and Whisper C++ on macOS
						and Linux. Your audio stays on your machine.
					</p>
				</div>
			</section>
			<section>
				<div>
					<h2>Or choose a service.</h2>
					<p>
						Bring your own key for OpenAI, Groq, Deepgram, ElevenLabs or
						Mistral. Audio goes straight to the one you pick.
					</p>
				</div>
			</section>
			<section>
				<div>
					<h2>See how it works.</h2>
					<p>Watch the five-minute setup, or read the code.</p>
				</div>
				<div class="links">
					<a
						class="cta quiet"
						href="https://www.youtube.com/watch?v=1jYgBMrfVZs"
						>Watch the setup</a
					>
					<a class="cta quiet" href={`${repo}/tree/v${version}/apps/whispering`}
						>Read the code</a
					>
				</div>
			</section>
		</div>
	</main>
</BaseLayout>

<style>
	.mic {
		margin-bottom: 16px;
	}
	.cards {
		margin-top: 64px;
	}
	.links {
		display: flex;
		flex-wrap: wrap;
		gap: 8px 12px;
	}
</style>
