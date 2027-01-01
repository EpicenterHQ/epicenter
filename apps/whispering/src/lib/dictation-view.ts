/**
 * What a screen may know about dictation, apart from how it happens.
 *
 * The main window reads the microphone from `dictation.svelte.ts`, which
 * repeats what Rust says it is. The pill's window loads that module too.
 *
 * The main window's layout supplies the view. A screen reads each note
 * from the recordings query and words with `showResult` in
 * `result.ts`; nothing about a recording is a toast.
 *
 * Readers call the methods inside a template or `$derived`; each answers the
 * current value and Svelte tracks it.
 */
import { createContext } from 'svelte';

import type { Microphone, Need, WindowPress } from './bindings.gen.ts';

export type DictationView = {
	/**
	 * The microphone now: its level and whether it hears only silence are on
	 * it while it listens, and why the last press made no recording once it
	 * is idle.
	 */
	microphone(): Microphone;
	press(intent: WindowPress): void;
	/**
	 * The shortcut that starts and stops recording from any app, as a person
	 * reads it (`⌘⇧;`); empty when it is off or could not be held.
	 */
	shortcut(): string;
	shortcutKeys(): string[];
	cancelShortcut(): string;
	/**
	 * What dictation still needs, as Rust last listed it; empty when
	 * everything is set. `showNeed` in `needs.ts` words each one.
	 */
	needs(): Need[];
};

/** The view the screens under a layout read; the main window's layout sets the real one. */
export const [getDictation, setDictation] = createContext<DictationView>();
