/**
 * The person's settings, `settings.json`, which Rust alone reads and writes
 * (`settings.rs`). Rust holds the one definition of the file: every key,
 * its type and its default. `Settings`, the defaults and each key's JSON
 * Schema are generated from it, and nothing here parses or writes the file.
 *
 * No key is ever missing from what `read` answers: a file that is not
 * there, or a value of the wrong kind, reads as that key's default. So
 * "not set up" is never a missing key; it is an empty address or model,
 * which Rust works out too (`transcriber` here, `cleanup.rs` for cleanup).
 */
import { defineErrors } from 'wellcrafted/error';
import { Ok } from 'wellcrafted/result';
import {
	commands,
	DEFAULT_SETTINGS,
	DEFAULT_TRANSCRIBER,
	type Settings as Change,
	SETTINGS_SCHEMA,
	type Transcriber,
} from './bindings.gen.ts';

/**
 * Every setting, by its `group.name` key. The generated type marks each key
 * optional, which is what a change is; a read answers them all.
 */
export type Settings = Required<Change>;

export type { Transcriber };

/** Every setting at its default: what a fresh install reads. */
export const DEFAULTS: Settings = DEFAULT_SETTINGS;

/**
 * What transcribes a take on a fresh install, and each setting's JSON
 * Schema, by key: its type, default and description.
 */
export { DEFAULT_TRANSCRIBER, SETTINGS_SCHEMA };

const SettingsError = defineErrors({
	/** The file is there and could not be read; the message is Rust's. */
	ReadFailed: ({ message }: { message: string }) => ({ message }),
	/** The change was refused, or the file could not be written. */
	WriteFailed: ({ message }: { message: string }) => ({ message }),
});

export const settings = {
	/** The settings kept; every default when the file is not there. */
	async read() {
		const { data, error } = await commands.settingsRead();
		if (error !== null) return SettingsError.ReadFailed({ message: error });
		return Ok(data as Settings);
	},

	/**
	 * Set the keys of `change`, keeping the rest as the file holds them
	 * now. Answers the settings written.
	 */
	async update(change: Change) {
		const { data, error } = await commands.settingsUpdate(change);
		if (error !== null) return SettingsError.WriteFailed({ message: error });
		return Ok(data as Settings);
	},

	/**
	 * What transcribes a take: exactly one of the two providers the file
	 * keeps, or null when the one in use is not filled in.
	 */
	async transcriber() {
		const { data, error } = await commands.settingsTranscriber();
		if (error !== null) return SettingsError.ReadFailed({ message: error });
		return Ok(data);
	},
};
