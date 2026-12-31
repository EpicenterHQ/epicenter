<script lang="ts">
	import { buttonStyles, Checkbox, Input, List, Row } from '@epicenter/ui';
	let title = $state('');
	let tasks = $state([
		{ id: 'train', title: 'Book train tickets', done: false },
		{ id: 'bag', title: 'Pack a bag', done: true },
	]);
</script>

<form
	class="mb-4 flex gap-2"
	onsubmit={(event) => {
		event.preventDefault();
		if (!title.trim()) return;
		tasks.push({ id: crypto.randomUUID(), title: title.trim(), done: false });
		title = '';
	}}
>
	<Input
		variant="inset"
		aria-label="Add a task"
		placeholder="Add a task"
		bind:value={title}
	/>
	<button type="submit" class={buttonStyles({ variant: 'raised', size: 'lg' })}>
		Add
	</button>
</form>
<List label="Tasks" variant="grouped" density="roomy">
	{#each tasks as task (task.id)}
		<Row
			command={{
				id: task.id,
				label: task.title,
				run: () => (task.done = !task.done),
			}}
			done={task.done}
		>
			{#snippet start({ tabindex })}
				<Checkbox
					{tabindex}
					variant="completion"
					aria-label={'Done: ' + task.title}
					bind:checked={task.done}
				/>
			{/snippet}
		</Row>
	{/each}
</List>
