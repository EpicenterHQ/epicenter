import { type Command, isCommandAvailable } from './commands.js';
import type { When } from './when.js';

export type Destination = {
	id: string;
	title: string;
	href: string;
	searchText: string;
	when?: When;
};

export type PaletteResult<T extends Destination> =
	| { id: string; destination: T; command?: never }
	| { id: string; command: Command | Prompt; destination?: never };

function matches<T extends { searchText: string }>(
	items: readonly T[],
	query: string,
	limit = Infinity,
) {
	const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
	const results: T[] = [];
	for (const item of items) {
		if (results.length >= limit) break;
		if (words.length) {
			const text = item.searchText.toLowerCase();
			if (!words.every((word) => text.includes(word))) continue;
		}
		results.push(item);
	}
	return results;
}

/** Keep the rest of the matches reachable without burying commands below forty links. */
export function paletteResults<T extends Destination>(
	query: string,
	destinations: readonly T[],
	commands: readonly (Command | Prompt)[],
	scope: string,
): PaletteResult<T>[] {
	const only = query.trimStart().startsWith('>');
	const links = only
		? []
		: matches(destinations, query, 40).map((destination) => ({
				id: 'destination:' + destination.id,
				destination,
			}));
	const available = commands.filter(isCommandAvailable);
	const ids = new Set<string>();
	for (const command of available) {
		if (ids.has(command.id))
			throw new Error(`Duplicate palette command: ${command.id}`);
		ids.add(command.id);
	}
	const actions = matches(
		available.map((command) => ({
			id: JSON.stringify([
				scope,
				command.id,
				'href' in command ? command.href : null,
			]),
			command,
			searchText: command.label,
		})),
		only ? query.trimStart().slice(1) : query,
	);
	return [...links.slice(0, 3), ...actions, ...links.slice(3)];
}

export function mayPreselect(item: PaletteResult<Destination>, query: string) {
	return (
		item.destination !== undefined ||
		(query.trimStart().startsWith('>') &&
			('choices' in item.command ||
				item.command.href !== undefined ||
				item.command.preselect === true))
	);
}

/** The screen supplies the missing value as concrete, selectable outcomes. */
export type Choice = {
	id: string;
	label: string;
	detail?: string;
	run: () => void;
};

export type Prompt = Pick<Command, 'id' | 'label' | 'disabled' | 'pending'> & {
	placeholder: string;
	empty: string;
	choices: (query: string) => readonly Choice[];
};
