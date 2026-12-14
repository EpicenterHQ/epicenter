<script lang="ts">
	import { Button } from '@epicenter/ui';
	import { createQuery } from '@tanstack/svelte-query';
	import { runMutation } from 'wellcrafted/query';
	import CheckIcon from '@lucide/svelte/icons/check';
	import SendIcon from '@lucide/svelte/icons/send';
	import { toast } from 'svelte-sonner';
	import type { Dictation } from '#lib/bindings.gen.ts';
	import { dictationsMutations, dictationsQueries, queryClient } from '#lib/queries.ts';
	import { sectionHref } from '#lib/settings-sections.ts';
	import type { Draft } from '../DictationEditor.svelte';

	let { item, onedit }: { item: Dictation; onedit: (draft: Draft) => void } = $props();
	const status = $derived(item.delivery);
	const home = createQuery(() => dictationsQueries.destination());
	const changed = $derived(status && status.kind !== 'unavailable' && status.version !== item.version);
	let open = $state(false);
	let busy = $state(false);
	let failure = $state('');
	let link = $state('');
	const queued = $derived(status?.kind === 'pending' && !status.attempted);
	const address = $derived(link.trim().split('/#')[0]);
	const canSend = $derived(/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[a-z0-9]{8}$/.test(item.id));

	function review() {
		failure = '';
		link = home.data ?? '';
		if (!link) return;
		open = true;
	}

	async function send() {
		if (busy || changed || !link || link !== home.data) return;
		busy = true;
		failure = '';
		try {
			const { error } = await runMutation(queryClient, dictationsMutations.send, {
				id: item.id, version: item.version, link: link.trim(),
			});
			if (error) {
				failure = error.message;
				if (!open) toast.error(failure);
				return;
			}
			open = false;
		} finally {
			busy = false;
		}
	}

	async function cancel() {
		if (busy || status?.kind !== 'pending') return;
		busy = true;
		try {
			const { error } = await runMutation(queryClient, dictationsMutations.cancel, { id: item.id, version: status.version });
			if (error) toast.error(error.message);
		} finally {
			busy = false;
		}
	}
</script>

{#if open}
	<form
		aria-label="Send to Epicenter"
		class="flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-3 text-sm"
		onsubmit={(event) => { event.preventDefault(); void send(); }}
		{@attach (node: HTMLFormElement) => {
			node.querySelector('button')?.focus({ preventScroll: true });
			node.scrollIntoView({ block: 'nearest' });
		}}
	>
		<div class="space-y-1">
			<h2 class="font-medium">Send a copy to Epicenter?</h2>
			<p class="wrap-anywhere">{address}</p>
			<p class="text-muted-foreground">This sends the saved passage{item.recordedAt != null ? ' and recording time' : ''}. Audio stays here. Later edits stay separate.</p>
		</div>
		<blockquote class="max-h-40 overflow-auto border-s-2 ps-3 whitespace-pre-wrap wrap-anywhere">{item.body}</blockquote>
		{#if item.recordedAt != null}<p class="text-muted-foreground">Recorded {new Date(item.recordedAt).toLocaleString()}</p>{/if}
		{#if link !== home.data}<p role="alert">The destination changed. Close this preview and review the new address.</p>{/if}
		{#if failure}
			<p role="alert" class="text-destructive">{#if status?.kind === 'pending'}{queued ? 'Queued.' : 'Delivery unconfirmed.'} This passage is in your outbox. {/if}{failure}</p>
		{/if}
		<div class="flex flex-wrap justify-end gap-2">
			<Button type="button" variant="plain" disabled={busy} onclick={() => (open = false)}>{status?.kind === 'pending' ? 'Close' : 'Cancel'}</Button>
			<Button type="submit" variant="primary" pending={busy} disabled={link !== home.data || busy || changed}>{status?.kind === 'pending' ? 'Check and retry' : 'Send a copy'}</Button>
		</div>
	</form>
{:else}
	<div class="flex flex-col items-start gap-2 text-sm text-muted-foreground" aria-live="polite">
		{#if status?.kind === 'sent'}
			<p class="flex items-center gap-1.5"><CheckIcon class="size-4 shrink-0" />
				{changed ? 'Earlier version sent' : 'Sent to Epicenter'} · {new Date(status.confirmed).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
			</p>
			{#if status.deleted}<p>Epicenter reported this copy deleted when it confirmed delivery.</p>{/if}
			{#if changed}<p>Your edits are local. Save a new copy to send them separately.</p>{/if}
		{:else if status?.kind === 'unavailable'}
			<p role="alert">Couldn’t read delivery status. Reopen History before sending.</p>
		{:else if status?.kind === 'pending'}
			<p class="font-medium text-foreground">{changed ? 'Text changed since approval' : queued ? 'Queued' : 'Delivery unconfirmed'}</p>
			<p>{changed ? (queued ? 'The queued words changed. Remove this entry before sending the edited text.' : 'The earlier version may have arrived. Check Epicenter before sending a new copy.') : status.problem ?? 'Check the receipt or retry this passage.'}</p>
			<div class="flex flex-wrap gap-2">
				{#if !home.data}
					<Button href={sectionHref('epicenter')}>Reconnect in Settings</Button>
				{:else if !changed}
					<Button disabled={busy} onclick={review}>Retry…</Button>
				{/if}
				<Button variant="plain" disabled={busy} onclick={cancel}>Remove from outbox</Button>
			</div>
			<p class="text-xs">Removing it won’t recall a copy already sent.</p>
		{:else if home.data && canSend && item.body.trim()}
			<Button variant="plain" class="-ms-2.5 text-foreground" disabled={busy || home.isPending} onclick={review}><SendIcon /> Send a copy…</Button>
		{/if}
		{#if changed || (home.data && !canSend && item.body.trim())}
			<Button onclick={() => onedit({ body: item.body, at: item.recordedAt ?? null })}>Save as new copy…</Button>
		{/if}
	</div>
{/if}
