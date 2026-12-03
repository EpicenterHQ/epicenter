/**
 * What a screen may know about dictation, apart from how it happens.
 *
 * The main window reads the live take from `dictation.svelte.ts`. The
 * pill window reads the state sent by the main window.
 *
 * Screens run window actions by name through `perform`. The main window's
 * layout supplies the view and sends hold-to-talk key changes to dictation
 * directly. What became of a take is `outcome()` and `result(id)`, worded
 * by `showResult` in `take-result.ts`; nothing about a take is a toast.
 *
 * Readers call the methods inside a template or `$derived`; each answers the
 * current value and Svelte tracks it.
 */
import { createContext } from 'svelte';
import type { InferErrors } from 'wellcrafted/error';
import type { WindowActionName } from './actions';
import type { DictationError } from './dictation.svelte';
import type { Outcome, TakeResult } from './take-result';

/** What started a take. */
export type Trigger =
	/** `toggle-recording`: the Record button, the start-and-stop shortcut, the pill, or another call. */
	| 'toggle'
	/** The hold-to-talk shortcut: the take lasts while the key is down. */
	| 'hold';

/** The take under way, if any. */
export type Take =
	| { kind: 'idle' }
	| { kind: 'starting' }
	| { kind: 'recording'; startedAt: number; trigger: Trigger }
	| { kind: 'stopping' };

/**
 * Why `textOf` has no text: no transcriber is set up, or the model or the
 * server answered an error. `fix` says where to repair it when Settings can.
 */
export type TextFailure = Extract<
	DictationFailure,
	{ name: 'NoTranscriber' | 'NotTranscribed' }
>;

/** Where a person goes to fix something: a link in the window. */
export type Fix = { label: string; href: string };

/**
 * A failure of a take: the step, what went wrong at it, and where to fix
 * it when Settings can. The call that ran the step answers it, and it is
 * the take's result (`take-result.ts`).
 */
export type DictationFailure = InferErrors<typeof DictationError>;

/** What `toggle-recording` answers: whether a take records now, and the id of the one it saved. */
export type Toggled = { recording: true } | { recording: false; id?: string };

/**
 * One thing dictation still needs before it works end to end, or that
 * Settings can put right. Home says each one, and the sidebar marks
 * Settings while there is any.
 */
export type Need = {
	id: 'server' | 'model' | 'accessibility' | 'storage';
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
	/** The take under way. */
	take(): Take;
	keys(): Keys;
	/** The microphone's level, 0 to 1, while recording. */
	level(): number;
	/** Whether the microphone has sent only silence for the last few seconds of this take. */
	silent(): boolean;
	/**
	 * What became of the latest take, read from its recording's result, so
	 * an earlier take that finishes later never covers it. Undefined before
	 * the first take and once dismissed.
	 */
	outcome(): Outcome | undefined;
	/** What became of the recording `id`'s take since the app opened. */
	result(id: string): TakeResult | undefined;
	/** What dictation still needs; empty when everything is set. */
	needs(): Need[];

	/** Run a window action by name. It answers nothing: a take's failure is its outcome. */
	perform(name: WindowActionName): void;
	/** Transcribe the recording `id` again, then clean up and deliver it. */
	transcribe(id: string): void;
	/** Drop any transcription of `id` under way; call before deleting it. */
	forget(id: string): void;
	/** Clear the latest take's outcome. Each recording keeps its own result. */
	dismiss(): void;
};

/** The view the screens under a layout read; the main window's layout sets the real one. */
export const [getDictation, setDictation] = createContext<DictationView>();
