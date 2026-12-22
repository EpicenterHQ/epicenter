<script lang="ts">
	import { Button, Checkbox, Input, List, Row } from '@epicenter/ui';
	let title = $state('');
	let tasks = $state([
		{ title: 'Book train tickets', done: false },
		{ title: 'Pack a bag', done: true },
	]);
</script>

<form
	class="mb-4 flex gap-2"
	onsubmit={(event) => {
		event.preventDefault();
		if (!title.trim()) return;
		tasks.push({ title: title.trim(), done: false });
		title = '';
	}}
>
	<Input
		variant="inset"
		aria-label="Add a task"
		placeholder="Add a task"
		bind:value={title}
	/>
	<Button type="submit" variant="raised" size="lg">Add</Button>
</form>
<List label="Tasks" variant="grouped" density="roomy">
	{#each tasks as task, index (task)}
		<Row
			value={String(index)}
			done={task.done}
			onclick={() => (task.done = !task.done)}
		>
			{#snippet start()}
				<Checkbox
					variant="completion"
					aria-label={'Done: ' + task.title}
					bind:checked={task.done}
				/>
			{/snippet}
			{task.title}
		</Row>
	{/each}
</List>
