<script lang="ts">
	import { Button } from '@epicenter/ui';

	let { dark }: { dark: boolean } = $props();
	let open = $state(new URLSearchParams(location.search).has('surfaces'));
	let softness = $state(0);
	let tint = $state(0);
	let hue = $state(0);
	const recipe = $derived({
		'--surface-softness': softness / 100,
		'--tint': tint / 100,
		'--hue': hue,
	});

	const surfaces = [
		['Page', '--background'],
		['Card', '--card'],
		['Secondary', '--secondary'],
	] as const;
	const pixel = document
		.createElement('canvas')
		.getContext('2d', { willReadFrequently: true })!;
	function luminance(color: string) {
		pixel.fillStyle = color;
		pixel.fillRect(0, 0, 1, 1);
		const rgb = pixel.getImageData(0, 0, 1, 1).data;
		function linear(byte: number) {
			const v = byte / 255;
			return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
		}
		return (
			0.2126 * linear(rgb[0]!) +
			0.7152 * linear(rgb[1]!) +
			0.0722 * linear(rgb[2]!)
		);
	}
	function contrast(a: number, b: number) {
		return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
	}
	let ratios = $state<{ muted: number; regular: number }[]>([]);
	$effect(() => {
		const root = document.documentElement;
		for (const [name, value] of Object.entries(recipe))
			root.style.setProperty(name, String(value));
		// Wait for the gallery to apply the mode before sampling Home's actual text override.
		dark;
		if (!open) return;
		const frame = requestAnimationFrame(() => {
			const styles = getComputedStyle(root);
			const muted = luminance(styles.getPropertyValue('--muted-foreground'));
			const regular = luminance(styles.getPropertyValue('--foreground'));
			ratios = surfaces.map(([, name]) => {
				const fill = luminance(styles.getPropertyValue(name));
				return {
					muted: contrast(muted, fill),
					regular: contrast(regular, fill),
				};
			});
		});
		return () => cancelAnimationFrame(frame);
	});
</script>

<details bind:open class="my-5 border-y py-3 text-sm">
	<summary class="cursor-pointer font-medium">Palette designer</summary>
	<div class="mt-3 grid min-w-0 gap-4">
		<p>
			One recipe for both modes. Softness moves white toward gray and near-black
			toward charcoal. Tint adds color. The app accent stays separate.
		</p>
		<div class="grid gap-2 sm:grid-cols-3 sm:gap-6">
			<label>
				<span class="flex items-center justify-between gap-2"
					>Surface softness <span aria-hidden="true">{softness}%</span></span
				>
				<input
					class="accent-foreground h-7 w-full"
					type="range"
					min="0"
					max="100"
					bind:value={softness}
					aria-valuetext={softness + '%'}
				/>
			</label>
			<label>
				<span class="flex items-center justify-between gap-2"
					>Tint strength <span aria-hidden="true">{tint}%</span></span
				>
				<input
					class="accent-foreground h-7 w-full"
					type="range"
					min="0"
					max="100"
					bind:value={tint}
					aria-valuetext={tint + '%'}
				/>
			</label>
			<label>
				<span class="flex items-center justify-between gap-2"
					>Hue <span aria-hidden="true">{tint ? hue + '°' : 'Neutral'}</span
					></span
				>
				<input
					class="accent-foreground h-7 w-full"
					type="range"
					min="0"
					max="359"
					bind:value={hue}
					disabled={!tint}
					aria-valuetext={hue + ' degrees'}
				/>
			</label>
		</div>
		<div>
			<p class="mb-2">
				Text contrast <span class="type-meta">· Aim for 4.5:1 or higher</span>
			</p>
			<div class="grid grid-cols-3 gap-2">
				{#each surfaces as [title, name], i}
					{@const ratio = ratios[i]}
					<div
						class="rounded-xl border px-2 py-3 sm:px-4"
						style:background={'var(' + name + ')'}
					>
						<div class="font-medium">{title}</div>
						{#if ratio}
							<div class="mt-1 text-xs tabular-nums">
								Regular {ratio.regular.toFixed(2)}:1
							</div>
							<div
								class="mt-1 text-xs tabular-nums"
								class:text-muted-foreground={ratio.muted >= 4.5}
							>
								Muted {ratio.muted.toFixed(2)}:1
							</div>
						{/if}
					</div>
				{/each}
			</div>
			{#if ratios.some((value) => value.muted < 4.5)}
				<p class="mt-2 text-xs">
					Use regular text on {surfaces
						.filter((_, i) => ratios[i]!.muted < 4.5)
						.map(([name]) => name.toLowerCase())
						.join(' and ')} surfaces. The palette’s muted text falls below 4.5:1 there.
				</p>
			{/if}
		</div>
		<div class="flex flex-wrap items-center justify-between gap-2">
			<code class="flex flex-wrap gap-x-3 text-xs select-all">
				{#each Object.entries(recipe) as [key, value]}<span
						>{key}: {value};</span
					>{/each}
			</code>
			<Button
				variant="secondary"
				command={{
					label: 'Reset palette',
					run: () => {
						softness = 0;
						tint = 0;
						hue = 0;
					},
				}}
			/>
		</div>
	</div>
</details>
