/**
 * What a screen reads and writes, as TanStack Query sees it: one client,
 * one rule that every query goes stale after every write, each read as a
 * query, and each write as a mutation. Most entries are one of Rust's
 * commands as generated (`bindings.gen.ts`), through `said`; the rest are
 * the plugins' commands.
 *
 * Writes to a recording share one scope, so they run one at a time in the
 * order made: a delete never races the edit it follows. So do writes to
 * the two text files, whose boxes save as a person types: an older save
 * landing last would undo the newer text with no sign. Settings take no
 * turns: a change lost to another flips back on screen.
 */
import { commands as recorder } from '@epicenter/recorder/native';
import { MutationCache, QueryClient } from '@tanstack/svelte-query';
import { defineErrors } from 'wellcrafted/error';
import { resultMutations, resultQueries } from 'wellcrafted/query';
import { Ok, type Result } from 'wellcrafted/result';
import {
	commands,
	type Dictation,
	type Settings,
	type TextFile,
} from './bindings.gen.ts';
import { local } from './local.ts';
import type { Listed } from './result.ts';

const CommandError = defineErrors({
	/** Rust refused, or failed; the message is its own sentence. */
	Refused: ({ message }: { message: string }) => ({ message }),
});

/**
 * A command's answer as a screen reads it. Rust says an error as a string,
 * and a screen reads `error.message`: this is the one place the two meet.
 */
async function said<T>(answer: Promise<Result<T, string>>) {
	const result = await answer;
	return result.error === null
		? result
		: CommandError.Refused({ message: result.error });
}

export const queryClient = new QueryClient({
	defaultOptions: {
		// The files are on this device: nothing waits for a network.
		queries: {
			networkMode: 'always',
			retry: false,
			staleTime: Number.POSITIVE_INFINITY,
		},
		mutations: { networkMode: 'always' },
	},
	mutationCache: new MutationCache({
		onSettled: (_data, _error, _variables, _rollback, _mutation, { client }) =>
			client.invalidateQueries(),
	}),
});

export const recordingsQueries = resultQueries(['recordings'], {
	/** Every recording, oldest first (ids sort by time). One call reads every note. */
	list: () => said<Listed[]>(commands.recordingsList()),
	/** How many bytes the recordings hold, notes and audio together. */
	size: () => said(commands.recordingsSize()),
});

export const recordingsMutations = resultMutations(['recordings'], {
	/** Transcribe a saved recording again; its note says what the try comes to. Refused for one with no audio. */
	transcribe: ({ id }: { id: string }) =>
		said(commands.recordingTranscribe(id)),
	/** Delete the recording's note and audio. Refused while it is being transcribed. */
	delete: ({ id }: { id: string }) => said(commands.recordingDelete(id)),
	/** Delete every recording older than `keepDays` days, but one being transcribed. Answers how many went. */
	deleteOlderThan: ({ keepDays }: { keepDays: number }) =>
		said(commands.recordingsDeleteOlder(keepDays)),
});

export const dictationsQueries = resultQueries(['dictations'], {
	list: () => said(commands.dictationsList()),
	destination: () => said(commands.dictationDestination()),
});

export const dictationsMutations = resultMutations(['dictations'], {
	connect: (link: string | null) => said(commands.dictationConnect(link)),
	send: ({
		id,
		version,
		link,
	}: {
		id: string;
		version: string;
		link: string;
	}) => said(commands.dictationSend(id, version, link)),
	cancel: ({ id, version }: { id: string; version: string }) =>
		said(commands.dictationCancel(id, version)),
	keep: ({ body, at }: { body: string; at: number | null }) =>
		said(
			commands.dictationKeep(
				body,
				at === null ? null : new Date(at).toISOString(),
			),
		),
	/** A null body deletes the item. Both operations check the text the editor opened. */
	change: ({ item, body }: { item: Dictation; body: string | null }) =>
		said(commands.dictationChange(item.id, item.body, body)),
});

export const settingsQueries = resultQueries(['settings'], {
	/** Every key at its value or its default: no key is ever missing. */
	read: () => said(commands.settingsRead()),
	/** What transcribes a recording, or null when the provider in use is not filled in. */
	transcriber: () => said(commands.settingsTranscriber()),
});

export const settingsMutations = resultMutations(['settings'], {
	/** Set the keys of `change`, keeping the rest as the file holds them now. */
	update: (change: Partial<Settings>) => said(commands.settingsUpdate(change)),
});

/** The dictionary and the cleanup prompt, each by its name in the folder. */
export const textFilesQueries = resultQueries(['textFiles'], {
	/** The file's text, or null when there is none and its reader falls back. */
	read: (path: TextFile) => said(commands.textFileRead(path)),
});

export const textFilesMutations = resultMutations(['textFiles'], {
	write: ({ path, text }: { path: TextFile; text: string }) =>
		said(commands.textFileWrite(path, text)),
	/** Delete the file, so its reader falls back. */
	remove: ({ path }: { path: TextFile }) => said(commands.textFileDelete(path)),
});

/** Whether a server's API key is kept, by the server's origin. The key itself is never read back. */
export const keysQueries = resultQueries(['keys'], {
	has: (baseUrl: string) => said(commands.keyExists(baseUrl)),
});

export const keysMutations = resultMutations(['keys'], {
	/** Keep `key` for the server at `baseUrl`; an empty key forgets the one kept. */
	set: ({ baseUrl, key }: { baseUrl: string; key: string }) =>
		said(commands.keySet(baseUrl, key)),
});

/** The models that transcribe on this computer, and whether each is downloaded. */
export const modelsQueries = resultQueries(['models'], {
	list: local.models,
});

export const modelsMutations = resultMutations(['models'], {
	download: ({
		id,
		onProgress,
	}: {
		id: string;
		onProgress: (share: number) => void;
	}) => local.download(id, onProgress),
	remove: ({ id }: { id: string }) => local.remove(id),
});

/** Whether the system opens Whispering at login; the system holds the answer. */
export const autostartQueries = resultQueries(['autostart'], {
	enabled: async () => Ok(await commands.autostartEnabled().catch(() => false)),
});

export const autostartMutations = resultMutations(['autostart'], {
	set: ({ on }: { on: boolean }) => said(commands.autostartSet(on)),
});

queryClient.setQueryDefaults(autostartQueries.enabled.key, { staleTime: 0 });

/**
 * What dictation still needs now: Rust works the list out afresh each time
 * (`needs.rs`), from the settings and the system. Another app may take the
 * keys, or System Settings change a permission, at any time: it is read
 * again after every write and when the window comes to the front.
 */
export const needsQueries = resultQueries(['needs'], {
	list: () => said(commands.needsList()),
});

queryClient.setQueryDefaults(needsQueries.list.key, { staleTime: 0 });

/** The microphones connected now. Asked again each time a screen opens it, and when the window comes to the front. */
export const microphonesQueries = resultQueries(['microphones'], {
	list: () => recorder.inputs(),
});

queryClient.setQueryDefaults(microphonesQueries.list.key, { staleTime: 0 });

// The window stays "visible" to the page while another app is in front, so
// TanStack's own refetch on focus, which watches visibility, never runs
// then. What is read afresh each time (the microphones, the settings, what
// dictation needs) is read again when the window comes to the front:
// AirPods connected meanwhile are in the list without opening it.
if (typeof window !== 'undefined') {
	window.addEventListener('focus', () => {
		void queryClient.refetchQueries({ type: 'active', stale: true });
	});
}

// `settings.json` is a file a person may edit: it is read again for each
// recording, when a screen opens and when the window comes back, so an edit
// needs no restart.
queryClient.setQueryDefaults(['settings'], { staleTime: 0 });

queryClient.setMutationDefaults(['recordings'], {
	scope: { id: 'recordings' },
});
// The dictionary and instructions save as a person types; in order, the
// last text typed is the one the file keeps.
queryClient.setMutationDefaults(['textFiles'], {
	scope: { id: 'textFiles' },
});
// A mutation keeps its input for `gcTime` after it settles; a key write keeps
// the typed API key, so it is dropped the moment nothing observes it.
queryClient.setMutationDefaults(['keys'], { scope: { id: 'keys' }, gcTime: 0 });
