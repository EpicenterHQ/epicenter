<script lang="ts">
	import {
		ExpandableSection,
		Field,
		Head,
		Input,
		List,
		Nav,
		route,
		Row,
	} from '@epicenter/ui';
	let topic = $state('');
	const destinations = ['Translate', 'Practice', 'Phrases'];
	const active = $derived(route.segments[1] ?? 'Practice');
</script>

<Head title="Nihongo">
	{#snippet under()}<Nav
			label="Language"
			links={destinations.map((label) => ({
				label,
				current: label === active,
				href: route.href('Practice', label),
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
					value={name}
					detail={i ? 'Finished' : 'In progress'}
					corner={i ? 'Mon' : 'Today'}
					onclick={() => (topic = name)}
				>
					{name}
				</Row>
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
{:else}<List label="Phrases">
		<Row detail="Coffee">コーヒー</Row><Row detail="Station">駅</Row>
	</List>{/if}
