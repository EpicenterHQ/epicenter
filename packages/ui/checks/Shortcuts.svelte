<script lang="ts">
	import Button from '../src/Button.svelte';
	import { useCommands } from '../src/keyboard.svelte.js';
	import Reply from '../src/Reply.svelte';
	import Row from '../src/Row.svelte';

	let calls = $state<string[]>([]);
	let mode = $state('command');
	let exclusive = $state(false);
	let pending = $state(false);
	let bound = $state(false);
	let disabled = $state(false);

	useCommands(
		() => [{ label: 'Page', shortcut: 'p', run: () => calls.push('page') }],
		{ lane: 'screen' },
	);
</script>

<output>{calls.join(' ')}</output>
<select aria-label="Submission" bind:value={mode}>
	<option value="command">Command</option>
	<option value="none">None</option>
	<option value="text">Text</option>
</select>
<input aria-label="Other editor" />
<label><input type="checkbox" bind:checked={bound} />Bound</label>
<label><input type="checkbox" bind:checked={disabled} />Disabled</label>
<label><input type="checkbox" bind:checked={exclusive} />Exclusive</label>
<label><input type="checkbox" bind:checked={pending} />Pending</label>
<Button
	{bound}
	command={{
		label: 'Local',
		shortcut: 'p',
		disabled,
		run: () => calls.push('local'),
	}}
/>
<ul>
	<Row
		command={{
			id: 'row',
			label: 'Row',
			shortcut: 'r',
			run: () => calls.push('row'),
		}}
	/>
</ul>
{#if mode === 'text'}
	<Reply label="Draft" onsend={(text) => calls.push(text)} />
{:else}
	<Reply
		label="Draft"
		{exclusive}
		primary={mode === 'none'
			? null
			: {
					label: pending ? 'Working' : 'Apply',
					shortcut: 'a',
					pending,
					run: () => calls.push('apply'),
				}}
	>
		{#snippet tools()}
			<Button
				command={{
					label: 'Tool',
					shortcut: 't',
					run: () => calls.push('tool'),
				}}
			/>
		{/snippet}
	</Reply>
{/if}
