import { commandIds, type KeyBindings, parseBindingKey } from './keyboard.js';
import { type AppHref, isAppHref } from './route.js';

export type Command = {
	label: string;
	shortcut?: string;
	disabled?: boolean;
	pending?: boolean;
} & ({ href: AppHref; run?: never } | { run: () => void; href?: never });

/** Change the ID when accepting a result would affect a different target. */
export type IdentifiedCommand = Command & { id: string };

export type CommandGroup = {
	label: string;
	commands: readonly IdentifiedCommand[];
};

export function isCommandAvailable(item: {
	disabled?: boolean;
	pending?: boolean;
	href?: string;
}) {
	return (
		!item.disabled &&
		!item.pending &&
		(item.href === undefined || isAppHref(item.href))
	);
}

export function followLink(href: AppHref) {
	location.assign(href);
}

export function runCommand(command: Command, follow = followLink) {
	if (!isCommandAvailable(command)) return;
	if (command.href !== undefined) follow(command.href);
	else command.run();
}

/** Build one keyboard layer. Reject aliases that would silently replace another command. */
export function commandBindings<T extends Command>(
	commands: readonly T[],
	follow: (href: AppHref) => void,
): KeyBindings {
	const keys = new Set<string>();
	const ids = new Set<string>();
	const bare = new Set<string>();
	const prefixes = new Set(['g']); // gg always belongs to scrolling.
	const bindings: KeyBindings = {};
	for (const command of commands) {
		const id =
			'id' in command && typeof command.id === 'string'
				? command.id
				: undefined;
		if (id !== undefined) {
			if (ids.has(id)) throw new Error(`Duplicate command: ${id}`);
			ids.add(id);
		}
		if (command.shortcut === undefined) continue;
		const parsed = parseBindingKey(command.shortcut);
		if (!parsed) throw new Error(`Empty shortcut for ${command.label}`);
		if (parsed.kind === 'chord') prefixes.add(parsed.prefix);
		if (parsed.kind === 'bare') bare.add(parsed.key);
		const key = JSON.stringify(parsed);
		if (keys.has(key))
			throw new Error(`Duplicate shortcut: ${command.shortcut}`);
		keys.add(key);
		// A disabled command still owns the key. Never fall through to another action.
		const handler = () => runCommand(command, follow);
		if (parsed.kind === 'chord') {
			if (id === undefined)
				throw new Error('A sequence needs a stable command ID');
			commandIds.set(handler, id);
		}
		bindings[command.shortcut] = handler;
	}
	for (const prefix of prefixes) {
		if (bare.has(prefix))
			throw new Error(`Shortcut is also a prefix: ${prefix}`);
	}
	return bindings;
}
