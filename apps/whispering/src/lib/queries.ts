/**
 * What a screen reads and writes, as TanStack Query sees it: one client,
 * one rule that every query goes stale after every write, each read as a
 * query, and each write as a mutation. Most entries are one of Rust's
 * commands as generated (`bindings.gen.ts`), through `said`; the rest are
 * the plugins' commands.
 *
 * Writes to one entity share one scope, so they run one at a time in the
 * order made: a delete never races the save it follows, and two settings
 * changes never write over each other.
 */
import { commands as recorder } from '@epicenter/recorder/native';
import { MutationCache, QueryClient } from '@tanstack/svelte-query';
import { defineErrors } from 'wellcrafted/error';
import { resultMutations, resultQueries } from 'wellcrafted/query';
import { Ok, type Result } from 'wellcrafted/result';
import { commands, type Settings, type TextFile } from './bindings.gen.ts';
import { local } from './local.ts';
import type { Listed } from './take-result.ts';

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
	/** Replace a recording's text with a person's own; nothing else its note says changes. */
	edit: ({ id, text }: { id: string; text: string }) =>
		said(commands.recordingEdit(id, text)),
	/** Delete the recording's note and audio; one being transcribed is cancelled. */
	delete: ({ id }: { id: string }) => said(commands.recordingDelete(id)),
	/** Delete every recording older than `keepDays` days. Answers how many went. */
	deleteOlderThan: ({ keepDays }: { keepDays: number }) =>
		said(commands.recordingsDeleteOlder(keepDays)),
});

export const settingsQueries = resultQueries(['settings'], {
	/** Every key at its value or its default: no key is ever missing. */
	read: () => said(commands.settingsRead()),
	/** What transcribes a take, or null when the provider in use is not filled in. */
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

/** Whether a paste at the cursor can land now. Asked again each time a screen opens it. */
export const pasteQueries = resultQueries(['paste'], {
	allowed: async () => Ok(await commands.pasteAllowed().catch(() => false)),
});

queryClient.setQueryDefaults(pasteQueries.allowed.key, { staleTime: 0 });

/** Whether the system opens Whispering at login; the system holds the answer. */
export const autostartQueries = resultQueries(['autostart'], {
	enabled: async () => Ok(await commands.autostartEnabled().catch(() => false)),
});

export const autostartMutations = resultMutations(['autostart'], {
	set: ({ on }: { on: boolean }) => said(commands.autostartSet(on)),
});

queryClient.setQueryDefaults(autostartQueries.enabled.key, { staleTime: 0 });

/**
 * Why each global shortcut Rust could not hold was not, by name. Rust
 * decides which keys to hold and holds them; a screen only reads this.
 */
export const shortcutsQueries = resultQueries(['shortcuts'], {
	problems: () => said(commands.shortcutsProblems()),
});

export const shortcutsMutations = resultMutations(['shortcuts'], {
	/** Let every shortcut go while `on`, so a key press can be read as a new one. */
	pause: ({ on }: { on: boolean }) => said(commands.shortcutsPause(on)),
});

// Another app may take or let go of the keys at any time.
queryClient.setQueryDefaults(shortcutsQueries.problems.key, { staleTime: 0 });

/** The microphones connected now. Asked again each time a screen opens it, and when the window comes to the front. */
export const microphonesQueries = resultQueries(['microphones'], {
	list: () => recorder.inputs(),
});

queryClient.setQueryDefaults(microphonesQueries.list.key, { staleTime: 0 });

// The window stays "visible" to the page while another app is in front, so
// TanStack's own refetch on focus, which watches visibility, never runs
// then. What is read afresh each time (the microphones, the settings, the
// shortcuts' problems) is read again when the window comes to the front:
// AirPods connected meanwhile are in the list without opening it.
if (typeof window !== 'undefined') {
	window.addEventListener('focus', () => {
		void queryClient.refetchQueries({ type: 'active', stale: true });
	});
}

// `settings.json` is a file a person may edit: it is read again for each
// take, when a screen opens and when the window comes back, so an edit
// needs no restart.
queryClient.setQueryDefaults(['settings'], { staleTime: 0 });

queryClient.setMutationDefaults(['recordings'], {
	scope: { id: 'recordings' },
});
queryClient.setMutationDefaults(['settings'], { scope: { id: 'settings' } });
// A pause and the resume after it reach Rust in the order made.
queryClient.setMutationDefaults(['shortcuts'], { scope: { id: 'shortcuts' } });
queryClient.setMutationDefaults(['textFiles'], {
	scope: { id: 'textFiles' },
});
// A mutation keeps its input for `gcTime` after it settles; a key write keeps
// the typed API key, so it is dropped the moment nothing observes it.
queryClient.setMutationDefaults(['keys'], { scope: { id: 'keys' }, gcTime: 0 });
