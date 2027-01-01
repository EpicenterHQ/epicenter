/**
 * What a screen reads and writes, as TanStack Query sees it: one client,
 * one rule that every query goes stale after every write, and `app`, each
 * read and write under a key. A screen says which it is where it uses one:
 * `query(app.settings.read)` to watch, `mutation(app.settings.update)` to
 * write. Run a write through `mutation`: a plain call skips the client, so
 * nothing on screen would refresh. Most entries are one of Rust's commands
 * as generated (`bindings.gen.ts`), through `said`; the rest are the
 * plugins' commands.
 *
 * Writes to a recording share one scope, so they run one at a time in the
 * order made: a delete never overtakes a transcription asked before it. So
 * do writes to the two text files, whose boxes save as a person types: an
 * older save landing last would undo the newer text with no sign. Settings
 * take no turns: a change lost to another flips back on screen.
 */
import { commands as recorder } from '@epicenter/recorder/native';
import { MutationCache, QueryClient } from '@tanstack/svelte-query';
import { defineErrors } from 'wellcrafted/error';
import { keyed } from 'wellcrafted/query';
import { Ok, type Result } from 'wellcrafted/result';

import {
	type Capability,
	commands,
	type HomeEdit,
	type PrefKey,
	type Settings_Serialize,
	type TextFile,
} from './bindings.gen.ts';
import { local } from './local.ts';
import { recordings } from './recordings.ts';

const CommandError = defineErrors({
	/** Rust refused, or failed; the message is its own sentence. */
	Refused: ({ message }: { message: string }) => ({ message }),
});

/**
 * A command's answer as a screen reads it. Rust says an error as a string,
 * and a screen reads `error.message`: this is the one place the two meet.
 */
async function said<T>(answer: Promise<Result<T, string>>) {
	const { data: value, error: refusal } = await answer;
	return refusal === null
		? Ok(value)
		: CommandError.Refused({ message: refusal });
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

export const app = {
	files: keyed(['files'], {
		legacy: () => said(commands.filesLegacy()),
	}),

	recordings: keyed(['recordings'], {
		unsaved: () => said(commands.unsavedList()),
		resolve: ({ id, discard }: { id: string; discard: boolean }) =>
			said(commands.unsavedResolve(id, discard)),
		/** Every recording, oldest first (ids sort by time). One call reads every note. */
		list: () => said(recordings.list()),
		/** How many bytes the recordings hold, notes and audio together. */
		size: () => said(commands.recordingsSize()),
		/** Transcribe a saved recording again; its note says what the try comes to. Refused for one with no audio. */
		transcribe: ({ id }: { id: string }) => said(recordings.transcribe(id)),
		correct: ({ id, base, text }: { id: string; base: string; text: string }) =>
			said(recordings.correct(id, base, text)),
		/** Delete the recording's note and audio. Refused while it is being transcribed. */
		delete: ({ id }: { id: string }) => said(recordings.remove(id)),
		/** Delete every recording older than `keepDays` days, but one being transcribed. Answers how many went. */
		deleteOlderThan: ({ keepDays }: { keepDays: number }) =>
			said(commands.recordingsDeleteOlder(keepDays)),
	}),

	settings: keyed(['settings'], {
		/** Every key at its value or its default: no key is ever missing. */
		read: () => said(commands.settingsRead()),
		/** What transcribes a recording, or null when the provider in use is not filled in. */
		transcriber: () => said(commands.settingsTranscriber()),
		/** Set the keys of `change`, keeping the rest as the file holds them now. */
		update: (change: Partial<Settings_Serialize>) =>
			said(commands.settingsUpdate(change)),
	}),

	/** The dictionary and the cleanup prompt, each by its name in the folder. */
	textFiles: keyed(['textFiles'], {
		/** The file's text, or null when there is none and its reader falls back. */
		read: (path: TextFile) => said(commands.textFileRead(path)),
		write: ({ path, text }: { path: TextFile; text: string }) =>
			said(commands.textFileWrite(path, text)),
		/** Delete the file, so its reader falls back. */
		remove: ({ path }: { path: TextFile }) =>
			said(commands.textFileDelete(path)),
	}),

	/** Whether a server's API key is kept, by the server's origin. The key itself is never read back. */
	keys: keyed(['keys'], {
		has: (baseUrl: string) => said(commands.keyExists(baseUrl)),
		/** Keep `key` for the server at `baseUrl`; an empty key forgets the one kept. */
		set: ({ baseUrl, key }: { baseUrl: string; key: string }) =>
			said(commands.keySet(baseUrl, key)),
	}),

	/** The models that transcribe on this computer, and whether each is downloaded. */
	models: keyed(['models'], {
		list: local.models,
		/** `onProgress` hears how far the download is, from 0 to 1. */
		download: (
			{ id }: { id: string },
			options?: { onProgress?: (share: number) => void },
		) => local.download(id, options?.onProgress ?? (() => {})),
		remove: ({ id }: { id: string }) => local.remove(id),
	}),

	/** Whether the system opens Whispering at login; the system holds the answer. */
	autostart: keyed(['autostart'], {
		enabled: async () =>
			Ok(await commands.autostartEnabled().catch(() => false)),
		set: ({ on }: { on: boolean }) => said(commands.autostartSet(on)),
	}),

	/**
	 * What dictation still needs now: Rust works the list out afresh each time
	 * (`needs.rs`), from the settings and the system. Another app may take the
	 * keys, or System Settings change a permission, at any time: it is read
	 * again after every write and when the window comes to the front.
	 */
	needs: keyed(['needs'], {
		list: () => said(commands.needsList()),
	}),

	/** The microphones connected now. Asked again each time a screen opens it, and when the window comes to the front. */
	microphones: keyed(['microphones'], {
		pending: async () => Ok(await commands.microphonePending()),
		request: () => said(commands.microphoneRequest()),
		list: () => recorder.inputs(),
	}),

	// Query the local snapshot only. Automatic invalidation after unrelated writes
	// must never contact your Epicenter or send an unfinished draft.
	homePreferences: keyed(['homePreferences'], {
		snapshot: () => said(commands.homeSnapshot()),
		update: ({
			address,
			save,
		}: {
			address: string | null;
			save: HomeEdit | null;
		}) => said(commands.homeUpdate(address, save)),
	}),

	/** Epicenter Cloud native connection state (zero-network local status + device-code flow). */
	epicenter: keyed(['epicenter'], {
		status: () => said(commands.epicenterStatus()),
		connect: (capability: Capability | null) =>
			said(commands.epicenterConnect(capability)),
		cancel: () => said(commands.epicenterCancel()),
		disconnect: (capability: Capability | null = null) =>
			said(commands.epicenterDisconnect(capability)),
	}),

	/** Epicenter Cloud shared preferences (`dictionary` and `cleanup-prompt`) over CAS records. */
	cloudPrefs: keyed(['cloudPrefs'], {
		/** Zero-network read of `cloud-prefs.json`; never hits the network on invalidation. */
		snapshot: () => said(commands.cloudPrefsSnapshot()),
		refresh: () => said(commands.cloudPrefsRefresh()),
		save: ({
			expectedAccountId,
			key,
			base,
			next,
		}: {
			expectedAccountId: string;
			key: PrefKey;
			base: string | null;
			next: string | null;
		}) => said(commands.cloudPrefsSave(expectedAccountId, key, base, next)),
	}),
};

queryClient.setQueryDefaults(app.autostart.enabled.key, { staleTime: 0 });
queryClient.setQueryDefaults(app.needs.list.key, { staleTime: 0 });
queryClient.setQueryDefaults(['microphones'], { staleTime: 0 });
queryClient.setQueryDefaults(['epicenter'], { staleTime: 0 });
queryClient.setQueryDefaults(['cloudPrefs'], { staleTime: 0 });

// The window stays "visible" to the page while another app is in front, so
// TanStack's own refetch on focus, which watches visibility, never runs
// then. What is read afresh each time (the microphones, the settings, what
// dictation needs) is read again when the window comes to the front:
// AirPods connected meanwhile are in the list without opening it.
if (typeof window !== 'undefined') {
	window.addEventListener('focus', () => {
		void queryClient.refetchQueries({ type: 'active', stale: true });
		void queryClient.refetchQueries({
			type: 'active',
			queryKey: app.recordings.list.key,
		});
	});
}

// `settings.json` is a file a person may edit: it is read again for each
// recording, when a screen opens and when the window comes back, so an edit
// needs no restart.
queryClient.setQueryDefaults(['settings'], { staleTime: 0 });

// A hidden window may have missed the worker's notification.
queryClient.setQueryDefaults(app.recordings.unsaved.key, { staleTime: 0 });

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
