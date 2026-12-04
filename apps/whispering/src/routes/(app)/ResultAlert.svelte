<!--
	What became of a take, as an alert: its few words as the title, the
	reason under them, and the fix and Dismiss at its end. The words are
	neutral and the icon alone says how it reads: a filled circle for a step
	that failed, a filled triangle for a warning, as on the pill. The words come from `showResult`, as the pill's do.
	`ResultNote` is the same thing as one small line under a recording.
-->
<script lang="ts">
	import * as Alert from '@epicenter/ui/alert';
	import { Button } from '@epicenter/ui/button';
	import { IconButton } from '@epicenter/ui/icon-button';
	import { Spinner } from '@epicenter/ui/spinner';
	import { cn } from '@epicenter/ui/utils';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import XIcon from '@lucide/svelte/icons/x';
	import type { Shown } from '#lib/take-result.ts';

	let {
		shown,
		ondismiss,
		banner = false,
		class: className,
	}: {
		shown: Shown;
		/** Offer Dismiss, and run this when it is pressed. */
		ondismiss?: () => void;
		/** A strip across the top of the window, flush under the title bar, and shorter. */
		banner?: boolean;
		class?: string;
	} = $props();

	/** Whether there is a fix or Dismiss to hold at the end. */
	const acts = $derived(shown.fix !== undefined || ondismiss !== undefined);

	const VARIANT = {
		busy: 'default',
		good: 'success',
		warn: 'warning',
		bad: 'destructive',
	} satisfies Record<Shown['tone'], Alert.AlertVariant>;
</script>

<!--
	The fix and Dismiss take a column of their own, as wide as they are, so
	no words run under them: the primitive keeps 72px for its action, which
	holds a small button and not "Set up transcription" beside Dismiss.
-->
<Alert.Root
	variant={VARIANT[shown.tone]}
	role={shown.tone === 'bad' ? 'alert' : 'status'}
	class={cn(
		// The icon sits at the middle of the words, whether they are one line or two.
		'*:[svg]:translate-y-0 *:[svg]:self-center',
		acts && 'has-[>svg]:grid-cols-[auto_1fr_auto] has-data-[slot=alert-action]:pr-3',
		banner && 'rounded-none border-0 border-b py-2',
		className,
	)}
>
	{#if shown.tone === 'busy'}
		<Spinner />
	{:else if shown.tone === 'good'}
		<CircleCheckIcon />
	{:else}
		<Alert.Glyph kind={shown.tone === 'warn' ? 'warning' : 'error'} />
	{/if}
	<Alert.Title>{shown.label}</Alert.Title>
	{#if shown.detail}
		<!-- The banner is two lines at most: a reason from outside that runs longer is cut, and whole on hover. -->
		<Alert.Description class={cn('col-start-2', banner && 'truncate')} title={banner ? shown.detail : undefined}>
			{shown.detail}
		</Alert.Description>
	{/if}
	{#if acts}
		<Alert.Action class="static col-start-3 row-span-2 row-start-1 flex items-center gap-1 self-center">
			{#if shown.fix}
				<Button variant="outline" size="sm" href={shown.fix.href}>{shown.fix.label}</Button>
			{/if}
			{#if ondismiss}
				<IconButton label="Dismiss" variant="ghost" size="xs" class="text-muted-foreground" onclick={ondismiss}>
					<XIcon />
				</IconButton>
			{/if}
		</Alert.Action>
	{/if}
</Alert.Root>
