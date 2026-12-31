<script lang="ts">
	import { goto } from '$app/navigation';
	import { Button, buttonStyles } from '@epicenter/ui';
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
	<a
		href={sectionHref('account')}
		data-slot="button"
		class={buttonStyles({ variant: 'link' })}
	>
		View approval
	</a>
{:else if grant?.state !== 'active'}
	{@const action = grant ? 'Reconnect' : 'Connect'}
	{@const permission =
		capability === 'data' ? 'shared preferences' : 'Intelligence'}
	<Button
		command={{
			label: !capability
				? 'Connect Epicenter'
				: inline
					? `${action} ${permission}`
					: action,
			disabled: disabled || pending || busy.current > 0,
			run: connect,
		}}
	/>
{/if}
