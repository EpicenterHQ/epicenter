/**
 * What a screen may know about dictation, apart from how it happens.
 *
 * Screens (Home, the sidebar, the recording strip, the pill) read this and
 * nothing else about a take. `dictation.svelte.ts` is the real one: it
 * records, transcribes, and delivers. The preview page hands the same
 * screens a made-up one, so every state can be seen without a microphone.
 *
 * ```txt
 *  button · pill · shortcut ── perform (run.ts) ──┐
 *  hold-to-talk keys ─────────────────────────────┤
 *                                                 ▼
 *   dictation.svelte.ts  ── records, transcribes, cleans up, delivers
 *            │
 *            ▼  DictationView (read methods, plus dismiss and show)
 *            │
 *   Home · strip · pill · sidebar status
 * ```
 *
 * A screen changes a take by calling an action through `perform`
 * (`run.ts`), never through this view. Dictation tells a person nothing
 * itself: `(app)/+layout.svelte` shows a failed call's answer, and a toast
 * for each new `outcome()`.
 *
 * Readers call the methods inside a template or `$derived`; each answers the
 * current value and Svelte tracks it.
 */
import { createContext } from 'svelte';

export type { AudioSource } from './platform/servers/servers';

/** What started a take. */
export type Trigger =
	/** `toggle-recording`: the Record button, the start-and-stop shortcut, the pill, or another call. */
	| 'toggle'
	/** The hold-to-talk shortcut: the take lasts while the key is down. */
	| 'hold'
	/** Hands-free heard speech. */
	| 'voice';

/** The take under way, if any. */
export type Take =
	| { kind: 'idle' }
	| { kind: 'starting' }
	| { kind: 'recording'; startedAt: number; trigger: Trigger }
	| { kind: 'stopping' };

/** Hands-free: the microphone stays open between takes and a take starts on speech. */
export type HandsFree =
	/** Not offered here, and why: a browser tab has no hands-free. */
	| { kind: 'unavailable'; why: string }
	| { kind: 'off' }
	| { kind: 'listening' };

/** Where finished text went. */
export type Destination = 'clipboard' | 'cursor';

/**
 * What became of the latest take after it stopped. The pill and Home show
 * it, and the main window's layout tells a person of each new one; a
 * failure stays until the next take, so it can be acted on.
 *
 * `voice` marks a take hands-free started on its own: the pill reports it,
 * and the layout stays quiet about it except when it fails.
 */
export type Outcome =
	| { kind: 'none' }
	| { kind: 'transcribing'; id: string }
	/** `at` is when it landed, so the pill can step aside a moment later. */
	| ({
			kind: 'delivered';
			id: string;
			to: Destination;
			at: number;
			voice: boolean;
	  } & Delivered)
	/** Paste at the cursor could not land; the text is on the clipboard instead. */
	| ({
			kind: 'copiedInstead';
			id: string;
			why: string;
			voice: boolean;
	  } & Delivered)
	/**
	 * No text came out. The recording is kept, unless `reason` is
	 * `notSaved`. `label` is a few words that fit the pill ("Needs a key");
	 * `why` is the sentence Home shows; `fix` says where to repair the cause.
	 */
	| {
			kind: 'failed';
			reason: FailedReason;
			id: string;
			label: string;
			why: string;
			fix?: Fix;
			voice: boolean;
	  };

/** What else a person should hear of text that went out. */
export type Delivered = {
	/** Cleanup was asked to run, and the text went out without it. */
	notCleaned?: NotCleaned;
	/** The server's own words, when the text that went out differs from them. */
	original?: string;
};

/**
 * The text of some audio, as `textOf` answers it: the dictionary and
 * cleanup applied, and nothing copied, pasted or saved. `text` is empty
 * when no speech was heard.
 */
export type Text = { text: string } & Delivered;

/**
 * Why `textOf` has no text: no transcriber is set up, or the model or the
 * server answered an error. `fix` says where to repair it when Settings can.
 */
export type TextFailure = {
	name: 'NoTranscriber' | 'NotTranscribed';
	message: string;
	fix?: Fix;
};

/** Why text went out without cleanup, and where to fix that when Settings can. */
export type NotCleaned = { why: string; fix?: Fix };

/** Which step left a finished take without text. */
export type FailedReason =
	/** The recording could not be saved; the call that stopped it answered why. */
	| 'notSaved'
	/** No transcription server or model is set. */
	| 'noTranscriber'
	/** The server or the model answered an error. */
	| 'notTranscribed'
	/** The take held no speech. */
	| 'noSpeech'
	/** The transcript could not be saved. */
	| 'transcriptNotSaved'
	/** The transcript could not be copied. */
	| 'notCopied';

/** Where a person goes to fix something: a link in the window. */
export type Fix = { label: string; href: string };

/** Which step a dictation call failed at. */
export type FailedStep =
	| 'RecordingNotStarted'
	| 'ListeningNotStarted'
	| 'RecordingNotFinished'
	| 'RecordingNotStopped'
	| 'RecordingNotSaved'
	| 'RecordingNotDeleted'
	| 'OldRecordingsNotDeleted'
	| 'CleanedTextNotSaved';

/**
 * A dictation call's failure: the step, what went wrong at it, and where
 * to fix it when Settings can. `dictation.svelte.ts` makes each one, with
 * its cause beside it for the log.
 */
export type DictationFailure = {
	name: FailedStep;
	message: string;
	fix?: Fix;
};

/** What `toggle-recording` answers: whether a take records now, and the id of the one it saved. */
export type Toggled = { recording: true } | { recording: false; id?: string };

/**
 * One thing dictation still needs before it works end to end. Home says
 * each one, and the sidebar marks Settings while there is any.
 */
export type Need = {
	id: 'server' | 'model' | 'accessibility';
	/** What is wrong and what still works, as the person reads it. */
	problem: string;
	fix: Fix;
};

/** The shortcuts that record from any app, as a person reads them: `⌘⇧;`. */
export type Keys = {
	/** Starts a take, and stops it; empty where no shortcut does, as in a browser tab. */
	toggle: string;
	/** Records while held; undefined while there is none. */
	hold?: string;
};

export type DictationView = {
	/** The take under way. */
	take(): Take;
	keys(): Keys;
	/** The microphone's level, 0 to 1, while recording or listening. */
	level(): number;
	/** Whether the microphone has sent only silence for the last few seconds of this take. */
	silent(): boolean;
	handsFree(): HandsFree;
	outcome(): Outcome;
	/** What dictation still needs; empty when everything is set. */
	needs(): Need[];
	/** Whether the recording `id` is with the transcription server now. */
	isTranscribing(id: string): boolean;
	/** Whether the recording `id`'s text is with the cleanup model now. */
	isCleaning(id: string): boolean;

	/** Clear the latest take's outcome, once the person has seen it. */
	dismiss(): void;
	/** Bring Whispering's window forward, at `href` (an address in the app, such as `/settings/microphone`). */
	show(href: string): void;
	/** Transcribe the recording `id` again, then clean up and deliver it. */
	transcribe(id: string): void;
	/** Drop any transcription of `id` under way; call before deleting it. */
	forget(id: string): void;
};

/** The view the screens under a layout read; the main window's layout sets the real one. */
export const [getDictation, setDictation] = createContext<DictationView>();
