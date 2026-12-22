<script lang="ts">
	import { Button, Disclosure, State } from '@epicenter/ui';

	import type { Run } from './execution.js';
	import { resultText } from './model.js';

	let {
		address,
		last,
		acknowledge,
	}: {
		address: string;
		last?: Run;
		acknowledge?: () => void;
	} = $props();

	const run = $derived(last?.action.address === address ? last : undefined);
	const failure = $derived(run?.status === 'error' ? run : undefined);
</script>

{#snippet checked()}
	<Button variant="outline" onclick={acknowledge}>I checked the outcome</Button>
{/snippet}

{#if last?.status === 'pending' && !run}
	<State kind="loading">Waiting for {last.action.address} to finish.</State>
{/if}
{#if run || acknowledge}
	<div class="grid gap-3" aria-live="polite">
		{#if run}
			<p class="group-label">
				Submitted at {new Date(run.submittedAt).toLocaleTimeString()}
			</p>
		{/if}
		{#if acknowledge || failure}
			<State
				kind={acknowledge || failure?.warning ? 'warning' : 'failed'}
				title={failure?.title ?? 'Check the previous run'}
				action={acknowledge ? checked : undefined}
			>
				{#if failure}
					<span class="block">{failure.error.message}</span>
					{#if failure.error.next}<code class="block">{failure.error.next}</code
						>{/if}
				{/if}
				{#if acknowledge}
					The action may have changed something. Check the outcome before
					running it again.
				{/if}
			</State>
		{:else if run?.status === 'pending'}
			<State kind="loading">{run.title} {run.action.address}…</State>
			<div class="flex flex-wrap items-center gap-3">
				<Button variant="outline" onclick={run.stop}>Stop waiting</Button>
				{#if !run.action.readOnly}<span class="type-meta"
						>The action may still finish.</span
					>{/if}
			</div>
			{#if run.progress !== undefined}<pre>{JSON.stringify(
						run.progress,
						null,
						2,
					)}</pre>{/if}
		{:else if run?.status === 'success'}
			{@const value = resultText(run.data)}
			<p class="font-medium">{run.title}</p>
			{#if value}
				<p class="bg-card rounded-xl p-4 wrap-anywhere whitespace-pre-wrap">
					{value.text || '""'}
				</p>
				{#if value.truncated}
					<p class="type-meta">
						Only part of the text is shown. See the full response for details.
					</p>
				{/if}
				{#if typeof run.data !== 'string'}
					<Disclosure summary="Full response">
						<pre class="text-sm">{JSON.stringify(run.data, null, 2)}</pre>
					</Disclosure>
				{/if}
			{:else}
				<pre class="bg-card rounded-xl p-4 text-sm">{JSON.stringify(
						run.data,
						null,
						2,
					)}</pre>
			{/if}
		{/if}
	</div>
{/if}
