import type { CommandGroup } from './commands.js';

export function paletteResults(groups: readonly CommandGroup[], query: string) {
	const term = query.trim().toLowerCase();
	const seen = new Set<string>();
	return groups.flatMap((group, index) =>
		group.commands.flatMap((command) => {
			if (seen.has(command.id))
				throw new Error('Duplicate palette command: ' + command.id);
			seen.add(command.id);
			if (!command.label.toLowerCase().includes(term)) return [];
			return [{ id: command.id, command, group: index }];
		}),
	);
}
