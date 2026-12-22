<script lang="ts">
	import { Feed, Nav, Post, route } from '@epicenter/ui';
	const posts = [
		{
			who: 'Nina',
			project: 'Audio',
			text: 'Reduced the delay between pressing Stop and seeing the transcript.',
		},
		{
			who: 'Leo',
			project: 'Editor',
			text: 'Drafts now reopen at the last cursor position.',
		},
		{
			who: 'Ada',
			project: 'Audio',
			text: 'Tested the microphone picker with a headset connected.',
		},
	];
	const section = $derived(route.segments[1] ?? 'All');
</script>

<Nav
	label="Projects"
	links={['All', 'Audio', 'Editor'].map((label) => ({
		label,
		href: '#/Activity/' + label,
		current: label === section,
	}))}
/>
<Feed label="Project updates">
	{#each posts.filter((p) => section === 'All' || section === p.project) as post (post.who)}
		<Post who={post.who} sub={post.project}>{post.text}</Post>
	{/each}
</Feed>
