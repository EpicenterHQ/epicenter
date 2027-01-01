<script lang="ts">
	import {
		buttonStyles,
		DropdownMenu,
		InputGroup,
		Label,
		Progress,
		Separator,
		Table,
		Tooltip,
	} from '@epicenter/ui';
	import { Ellipsis, Search } from '@lucide/svelte';
	let filter = $state('');
	let files = $state([
		{ name: 'Interview', value: 64 },
		{ name: 'Field notes', value: 32 },
		{ name: 'Opening', value: 100 },
	]);
</script>

<div class="grid gap-4">
	<Label for="downloads">Recording downloads</Label>
	<InputGroup.Root>
		<InputGroup.Input
			id="downloads"
			type="search"
			placeholder="Filter by title"
			bind:value={filter}
		/>
		<InputGroup.Addon><Search aria-hidden="true" /></InputGroup.Addon>
		<InputGroup.Addon align="inline-end">
			<InputGroup.Button
				command={{
					label: 'Clear',
					disabled: !filter,
					run: () => (filter = ''),
				}}
			/>
		</InputGroup.Addon>
	</InputGroup.Root>
	<Separator />
	<Tooltip.Provider>
		<Table.Root>
			<Table.Caption
				>Sample transfers. Use the menu to change progress.</Table.Caption
			>
			<Table.Header>
				<Table.Row>
					<Table.Head>Title</Table.Head><Table.Head>Progress</Table.Head
					><Table.Head>
						<span class="sr-only">Actions</span>
					</Table.Head>
				</Table.Row>
			</Table.Header>
			<Table.Body>
				{#each files.filter((file) => file.name
						.toLowerCase()
						.includes(filter.toLowerCase())) as file (file.name)}
					<Table.Row>
						<Table.Cell>{file.name}</Table.Cell>
						<Table.Cell class="w-full">
							<Tooltip.Root>
								<Tooltip.Trigger
									class="flex w-full items-center gap-2 text-xs tabular-nums"
									aria-label={'Progress for ' + file.name}
								>
									<Progress
										aria-label={file.name}
										value={file.value}
									/>{file.value}%
								</Tooltip.Trigger>
								<Tooltip.Content>{100 - file.value}% remaining</Tooltip.Content>
							</Tooltip.Root>
						</Table.Cell>
						<Table.Cell>
							<DropdownMenu.Root>
								<DropdownMenu.Trigger>
									{#snippet child({ props })}<button
											type="button"
											{...props}
											class={buttonStyles({ variant: 'ghost', size: 'icon' })}
											aria-label={'Actions for ' + file.name}
										>
											<Ellipsis />
										</button>{/snippet}
								</DropdownMenu.Trigger>
								<DropdownMenu.Content align="end" class="w-44">
									<DropdownMenu.Command
										command={{
											label: 'Finish download',
											disabled: file.value === 100,
											run: () => (file.value = 100),
										}}
									/>
									<DropdownMenu.Command
										command={{
											label: 'Reset progress',
											run: () => (file.value = 0),
										}}
									/>
								</DropdownMenu.Content>
							</DropdownMenu.Root>
						</Table.Cell>
					</Table.Row>
				{:else}
					<Table.Row>
						<Table.Cell colspan={3}>No matching recordings.</Table.Cell>
					</Table.Row>
				{/each}
			</Table.Body>
		</Table.Root>
	</Tooltip.Provider>
</div>
