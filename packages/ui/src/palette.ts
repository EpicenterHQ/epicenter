import { type Command, isCommandAvailable } from './commands.js';
import type { When } from './when.js';

export type Destination = {
	id: string;
	title: string;
	href: string;
	searchText: string;
	when?: When;
	/** Longer text inside the destination, in the order to prefer when several match. */
	passages?: readonly Passage[];
};

/** Something said or written inside a destination, and optionally who by. */
export type Passage = { by?: string; text: string };

/** The part of a passage around its first match. `hit` pieces are the words searched for. */
export type Excerpt = {
	by?: string;
	pieces: readonly { text: string; hit: boolean }[];
};

export type PaletteResult<T extends Destination> =
	| { id: string; destination: T; excerpt?: Excerpt; command?: never }
	| {
			id: string;
			command: Command | Prompt;
			destination?: never;
			excerpt?: never;
	  };

const wordsOf = (query: string) =>
	query.trim().toLowerCase().split(/\s+/).filter(Boolean);

function matches<T extends { searchText: string }>(
	items: readonly T[],
	query: string,
	limit = Infinity,
) {
	const words = wordsOf(query);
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

/** Search the original text, since lowercasing can move the position of a match. */
const pattern = (words: readonly string[], flags: string) =>
	new RegExp(
		`(${[...words]
			.sort((a, b) => b.length - a.length)
			.map((word) => word.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'))
			.join('|')})`,
		flags,
	);

/** Cut around the longest word: a short one such as "the" is rarely what was remembered. */
function excerpt({ by, text }: Passage, words: readonly string[]): Excerpt {
	const longest = words.reduce((a, b) => (b.length > a.length ? b : a));
	const at = Math.max(0, text.search(pattern([longest], 'iu')));
	const from = Math.max(0, at - 24);
	// Start at a space where there is one, so an excerpt rarely opens mid-word.
	const space = from ? text.slice(from, at).search(/\s/) : 0;
	const start = from + Math.max(0, space);
	const shown =
		(start ? '…' : '') +
		text
			.slice(start, at + 160)
			// A cut can land inside an emoji.
			.replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, '')
			.replace(/\s+/g, ' ')
			.trim() +
		(at + 160 < text.length ? '…' : '');
	return {
		by,
		pieces: shown
			.split(pattern(words, 'giu'))
			.map((piece, i) => ({ text: piece, hit: i % 2 === 1 }))
			.filter((piece) => piece.text),
	};
}

/**
 * Destinations found only through a passage. One passage must hold every word
 * the destination's own text lacks, so an excerpt can show why it matched.
 */
function within<T extends Destination>(
	destinations: readonly T[],
	query: string,
	limit: number,
) {
	const results: { id: string; destination: T; excerpt: Excerpt }[] = [];
	const words = wordsOf(query);
	if (!words.length) return results;
	const tests = words.map((word) => pattern([word], 'iu'));
	for (const destination of destinations) {
		if (results.length >= limit) break;
		if (!destination.passages?.length) continue;
		const own = destination.searchText.toLowerCase();
		const missing = tests.filter((_, i) => !own.includes(words[i]!));
		if (!missing.length) continue;
		const passage = destination.passages.find(({ text }) =>
			missing.every((test) => test.test(text)),
		);
		if (!passage) continue;
		results.push({
			id: 'destination:' + destination.id,
			destination,
			excerpt: excerpt(
				passage,
				words.filter((word) => !own.includes(word)),
			),
		});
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
	return [
		...links.slice(0, 3),
		...actions,
		...links.slice(3),
		...(only ? [] : within(destinations, query, 40)),
	];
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
