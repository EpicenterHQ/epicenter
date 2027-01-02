<script lang="ts">
	import { Feed, Nav, Post } from '@epicenter/ui';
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
	const project = () => location.hash.split(/[/?]/)[2] ?? 'All';
	let section = $state(project());
</script>

<svelte:window onhashchange={() => (section = project())} />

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
