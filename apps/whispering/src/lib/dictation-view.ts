/**
 * What a screen may know about dictation, apart from how it happens.
 *
 * The main window reads the microphone from `dictation.svelte.ts`, which
 * repeats what Rust says it is. The pill window reads the state sent by
 * the main window.
 *
 * Screens run window actions by name through `perform`. The main window's
 * layout supplies the view. What became of a recording is its note, which a screen reads
 * from the recordings query and words with `showResult` in
 * `take-result.ts`; nothing about a take is a toast.
 *
 * Readers call the methods inside a template or `$derived`; each answers the
 * current value and Svelte tracks it.
 */
import { createContext } from 'svelte';
import type { WindowActionName } from './actions';
import type { Microphone } from './platform/bindings.gen.ts';
import type { Recording } from './platform/notes.ts';
import type { Unrecorded } from './take-result';

/**
 * The microphone, as Rust holds it (`microphone.rs`): idle, opening,
 * listening or closing. A take is under way while it is not idle.
 */
export type Take = Microphone;

/**
 * The latest press this session: the recording it handed to the worker, or
 * the failure of one that made no recording. `tried` is what a try at
 * transcribing again came to when the note does not say it: one that made
 * no new text leaves the note as it was, and the pill alone says so.
 */
export type Latest =
	| { id: string; tried?: Recording }
	| { id?: undefined; failure: Unrecorded };

/** Where a person goes to fix something: a link in the window. */
export type Fix = { label: string; href: string };

/**
 * One thing dictation still needs before it works end to end, or that
 * Settings can put right. Home says each one, and the sidebar marks
 * Settings while there is any.
 */
export type Need = {
	id: 'server' | 'model' | 'accessibility';
	/** What is wrong and what still works, as the person reads it. */
	problem: string;
	fix: Fix;
};

/** The shortcuts that record from any app, as a person reads them: `⌘⇧;`. */
export type Keys = {
	/** Starts a take, and stops it; empty when the shortcut is off or could not be held. */
	toggle: string;
	/** Records while held; undefined while there is none. */
	hold?: string;
};

export type DictationView = {
	/** The microphone now: its level and whether it hears only silence are on it while it listens. */
	take(): Take;
	keys(): Keys;
	/** What dictation still needs; empty when everything is set. */
	needs(): Need[];

	/** Run a window action by name. It answers nothing: a take's failure is its outcome. */
	perform(name: WindowActionName): void;
	/** Transcribe the recording `id` again, then clean up and copy it. */
	transcribe(id: string): void;
};

/** The view the screens under a layout read; the main window's layout sets the real one. */
export const [getDictation, setDictation] = createContext<DictationView>();
