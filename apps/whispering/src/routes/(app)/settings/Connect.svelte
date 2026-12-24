<script lang="ts">
	import { goto } from '$app/navigation';
	import { Button } from '@epicenter/ui';
	import { createQuery, useIsMutating } from '@tanstack/svelte-query';
	import { mutation, query, runMutation } from 'wellcrafted/query';

	import type { Capability } from '#lib/bindings.gen.ts';
	import { toastOnError } from '#lib/feedback.ts';
	import { app, queryClient } from '#lib/queries.ts';
	import { sectionHref } from '#lib/settings-sections.ts';

	let {
		capability,
		inline = false,
		disabled = false,
	}: {
		capability: Capability | null;
		inline?: boolean;
		disabled?: boolean;
	} = $props();
	const status = createQuery(() => query(app.epicenter.status));
	const busy = useIsMutating({ mutationKey: ['epicenter'] });
	const grant = $derived(
		capability ? status.data?.metadata?.[capability] : null,
	);
	const pending = $derived(status.data?.flow?.state === 'pending');

	async function connect() {
		const { error } = await runMutation(
			queryClient,
			mutation(app.epicenter.connect),
			capability,
		);
		if (error !== null)
			return toastOnError(error, 'Could not start Epicenter sign-in');
		if (inline) await goto(sectionHref('account'));
	}
</script>

{#if inline && pending}
	<Button variant="link" href={sectionHref('account')}>View approval</Button>
{:else if grant?.state !== 'active'}
	<Button disabled={disabled || pending || busy.current > 0} onclick={connect}>
		{!capability
			? 'Connect Epicenter'
			: grant
				? 'Reconnect'
				: 'Connect'}{inline && capability
			? capability === 'data'
				? ' shared preferences'
				: ' Intelligence'
			: ''}
	</Button>
{/if}
