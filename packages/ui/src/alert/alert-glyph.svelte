<script lang="ts">
	import { cn } from "../utils.js";
	import type { SVGAttributes } from "svelte/elements";

	let {
		kind,
		class: className,
		...restProps
	}: SVGAttributes<SVGSVGElement> & {
		/** A filled circle for an error, a filled triangle for a warning. */
		kind: "error" | "warning";
	} = $props();
</script>

<!--
	An alert's mark as a filled shape with "!" cut out of it, which reads at 14px
	where an outline thins away. It is an `svg`, so the alert places, sizes and
	colours it as it does any icon; elsewhere give it `size-*` and `text-*`. The
	"!" takes `--card`, so set that where the surface behind is another colour.
-->
<svg
	data-slot="alert-glyph"
	viewBox="0 0 16 16"
	aria-hidden="true"
	class={cn("shrink-0", className)}
	{...restProps}
>
	{#if kind === "error"}
		<circle cx="8" cy="8" r="8" fill="currentColor" />
		<rect x="7.1" y="3.6" width="1.8" height="5.6" rx=".9" fill="var(--card)" />
		<circle cx="8" cy="11.6" r="1.05" fill="var(--card)" />
	{:else}
		<path
			d="M6.6 1.6a1.6 1.6 0 0 1 2.8 0l6.1 10.9A1.6 1.6 0 0 1 14.1 15H1.9a1.6 1.6 0 0 1-1.4-2.5z"
			fill="currentColor"
		/>
		<rect x="7.1" y="5" width="1.8" height="5" rx=".9" fill="var(--card)" />
		<circle cx="8" cy="12.2" r="1.05" fill="var(--card)" />
	{/if}
</svg>
