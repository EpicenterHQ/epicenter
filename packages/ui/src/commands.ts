import { type KeyBindings, parseBindingKey } from './keyboard.js';

/** One screen operation. The screen owns its availability and registers its key once. */
export type Command = {
	id: string;
	label: string;
	shortcut?: string;
	disabled?: boolean;
	pending?: boolean;
	run: () => void;
};

export function runCommand(command: Command) {
	if (!command.disabled && !command.pending) command.run();
}

/** Build one keyboard layer. Reject aliases that would silently replace another command. */
export function commandBindings(commands: readonly Command[]): KeyBindings {
	const keys = new Set<string>();
	const ids = new Set<string>();
	const bindings: KeyBindings = {};
	for (const command of commands) {
		if (ids.has(command.id)) throw new Error(`Duplicate command: ${command.id}`);
		ids.add(command.id);
		if (command.shortcut === undefined) continue;
		const parsed = parseBindingKey(command.shortcut);
		if (!parsed) throw new Error(`Empty shortcut for ${command.id}`);
		const key = JSON.stringify(parsed);
		if (keys.has(key)) throw new Error(`Duplicate shortcut: ${command.shortcut}`);
		keys.add(key);
		// A disabled command still owns the key. Never fall through to another action.
		bindings[command.shortcut] = () => runCommand(command);
	}
	return bindings;
}
