<script lang="ts">
	import {
		Avatar,
		Bar,
		Gist,
		Head,
		Message,
		Reply,
		Thread,
	} from '@epicenter/ui';
	let messages = $state<string[]>([]);
	let draft = $state('');
</script>

<div class="flex h-[26rem] min-w-0 flex-col">
	<Head title="Ada Chen" meta="Design review">
		{#snippet start()}<Avatar name="Ada Chen" />{/snippet}
	</Head>
	<Thread label="Design review">
		<Gist>Choose a time to review the recording flow.</Gist>
		<Message who="Ada" when="9:12" reactions={[{ emoji: '👍', count: 1 }]}
			>Can we test on my phone tomorrow morning?</Message
		>
		<Message
			variant="sent"
			when="9:14"
			reply={{ who: 'Ada', text: 'Can we test on my phone tomorrow morning?' }}
			>How about 10? I’ll bring the build.</Message
		>
		{#each messages as text}<Message variant="sent">{text}</Message>{/each}
	</Thread>
	<Bar>
		<Reply
			label="Reply to Ada"
			chips={['How about 10?', 'See you then.']}
			bind:value={draft}
			onsend={(text) => {
				messages.push(text);
				draft = '';
			}}
		/>
	</Bar>
</div>
