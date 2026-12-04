<!--
	What became of a take, as an alert: its few words as the title, the
	reason under them, and the fix and Dismiss at its end. The words are
	neutral and the icon alone says how it reads. The words come from `showResult`, as the pill's do.
	`ResultNote` is the same thing as one small line under a recording.
-->
<script lang="ts">
	import * as Alert from '@epicenter/ui/alert';
	import { Button } from '@epicenter/ui/button';
	import { IconButton } from '@epicenter/ui/icon-button';
	import { Spinner } from '@epicenter/ui/spinner';
	import { cn } from '@epicenter/ui/utils';
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import XIcon from '@lucide/svelte/icons/x';
	import type { Shown } from '#lib/take-result.ts';

	let {
		shown,
		ondismiss,
		class: className,
	}: {
		shown: Shown;
		/** Offer Dismiss, and run this when it is pressed. */
		ondismiss?: () => void;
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
	class={cn(acts && 'has-[>svg]:grid-cols-[auto_1fr_auto] has-data-[slot=alert-action]:pr-3', className)}
>
	{#if shown.tone === 'busy'}
		<Spinner />
	{:else if shown.tone === 'good'}
		<CircleCheckIcon />
	{:else}
		<CircleAlertIcon />
	{/if}
	<Alert.Title>{shown.label}</Alert.Title>
	{#if shown.detail}<Alert.Description class="col-start-2">{shown.detail}</Alert.Description>{/if}
	{#if acts}
		<Alert.Action class="static col-start-3 row-span-2 row-start-1 flex items-center gap-1 self-center">
			{#if shown.fix}
				<Button variant="outline" size="sm" href={shown.fix.href}>{shown.fix.label}</Button>
			{/if}
			{#if ondismiss}
				<IconButton label="Dismiss" variant="ghost" size="sm" onclick={ondismiss}><XIcon /></IconButton>
			{/if}
		</Alert.Action>
	{/if}
</Alert.Root>
