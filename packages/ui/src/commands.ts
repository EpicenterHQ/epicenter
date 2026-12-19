import { commandIds, type KeyBindings, parseBindingKey } from './keyboard.js';
import { type AppHref, isAppHref } from './route.js';

/** Register once on the screen. A link keeps native browser behavior, an action owns its work. */
export type Command = {
	id: string;
	label: string;
	shortcut?: string;
	disabled?: boolean;
} & (
	| { href: AppHref; run?: never; pending?: never; preselect?: never }
	| {
			run: () => void;
			href?: never;
			pending?: boolean;
			/** Safe to highlight automatically in commands-only search, such as opening a picker. */
			preselect?: true;
	  }
);

/** Prompts share the same availability rules. An unavailable shortcut still owns its key. */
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

export function activate(command: Command, follow: (href: AppHref) => void) {
	if (!isCommandAvailable(command)) return;
	if (command.href !== undefined) follow(command.href);
	else command.run();
}

/** Build one keyboard layer. Reject aliases that would silently replace another command. */
export function commandBindings(
	commands: readonly Command[],
	follow: (href: AppHref) => void,
): KeyBindings {
	const keys = new Set<string>();
	const ids = new Set<string>();
	const bare = new Set<string>();
	const prefixes = new Set(['g']); // gg always belongs to scrolling.
	const bindings: KeyBindings = {};
	for (const command of commands) {
		if (ids.has(command.id))
			throw new Error(`Duplicate command: ${command.id}`);
		ids.add(command.id);
		if (command.shortcut === undefined) continue;
		const parsed = parseBindingKey(command.shortcut);
		if (!parsed) throw new Error(`Empty shortcut for ${command.id}`);
		if (parsed.kind === 'chord') prefixes.add(parsed.prefix);
		if (parsed.kind === 'bare') bare.add(parsed.key);
		const key = JSON.stringify(parsed);
		if (keys.has(key))
			throw new Error(`Duplicate shortcut: ${command.shortcut}`);
		keys.add(key);
		// A disabled command still owns the key. Never fall through to another action.
		const handler = () => activate(command, follow);
		if (parsed.kind === 'chord') commandIds.set(handler, command.id);
		bindings[command.shortcut] = handler;
	}
	for (const prefix of prefixes) {
		if (bare.has(prefix))
			throw new Error(`Shortcut is also a prefix: ${prefix}`);
	}
	return bindings;
}
