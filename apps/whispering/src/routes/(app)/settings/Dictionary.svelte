<script lang="ts">
	import { createQuery } from '@tanstack/svelte-query';
	import { query } from 'wellcrafted/query';

	import { app } from '#lib/queries.ts';
	import { sectionHref } from '#lib/settings-sections.ts';

	import HomePreferences from './HomePreferences.svelte';
	import SharedPreferences from './SharedPreferences.svelte';
	import TextFileEditor from './TextFileEditor.svelte';

	const settings = createQuery(() => query(app.settings.read));
	const epicenter = createQuery(() => query(app.epicenter.status));
	const metadata = $derived(epicenter.data?.metadata);
	const dataGrant = $derived(metadata?.data);
	const preferencesSource = $derived(settings.data?.['preferences.source']);
</script>

<TextFileEditor
	path="dictionary.txt"
	legend="Dictionary on this device"
	rows={6}
	placeholder={'Epicenter\nwhisper ring -> Whispering\num ->'}
>
	One spelling or correction per line. Local rules take priority over shared
	rules. Use <code>um -></code> to remove a word.
</TextFileEditor>

{#if preferencesSource === 'epicenter' && dataGrant?.state === 'active' && metadata}
	{#key JSON.stringify([metadata.accountId, dataGrant?.grantId])}
		<SharedPreferences accountId={metadata.accountId} />
	{/key}
{:else if preferencesSource === 'epicenter'}
	<a class="text-sm underline" href={sectionHref('account')}
		>Connect shared preferences in Epicenter account</a
	>
{:else if preferencesSource === 'home'}
	<HomePreferences />
{/if}
