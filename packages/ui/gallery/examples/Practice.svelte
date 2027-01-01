<script lang="ts">
	import {
		ExpandableSection,
		Field,
		Head,
		Input,
		List,
		Nav,
		Row,
	} from '@epicenter/ui';
	let topic = $state('');
	const destinations = ['Translate', 'Practice', 'Phrases'];
	const tab = () => location.hash.split(/[/?]/)[2] ?? 'Practice';
	let active = $state(tab());
</script>

<svelte:window onhashchange={() => (active = tab())} />

<Head title="Nihongo">
	{#snippet under()}<Nav
			label="Language"
			links={destinations.map((label) => ({
				label,
				current: label === active,
				href: '#/Practice/' + label,
			}))}
		/>{/snippet}
</Head>
{#if active === 'Practice'}
	<ExpandableSection
		framed={false}
		title="Past sessions"
		level={3}
		detail="2 conversations"
		open
	>
		<List label="Past sessions" variant="table" style="--list-title:60%">
			{#each ['Ordering coffee', 'Asking for directions'] as name, i}
				<Row
					command={{ id: name, label: name, run: () => (topic = name) }}
					detail={i ? 'Finished' : 'In progress'}
					corner={i ? 'Mon' : 'Today'}
				/>
			{/each}
		</List>
		{#if topic}<div class="p-3">
				<p class="type-meta">{topic}</p>
				{topic === 'Ordering coffee'
					? 'コーヒーをください。'
					: '駅はどこですか？'}
			</div>{/if}
	</ExpandableSection>
{:else if active === 'Translate'}<div class="grid gap-3 p-4">
		<Field.Field>
			<Field.Label for="example-japanese">Japanese</Field.Label>
			<Input id="example-japanese" value="駅はどこですか？" readonly />
		</Field.Field>
		<p>Where is the station?</p>
	</div>
{:else}<dl aria-label="Phrases">
		<dt>コーヒー</dt>
		<dd>Coffee</dd>
		<dt>駅</dt>
		<dd>Station</dd>
	</dl>{/if}
