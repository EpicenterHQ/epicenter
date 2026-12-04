/**
 * What became of a take, and the words for it. `TakeResult` is the one
 * record of how a take is going or how it ended, and `showResult` is the
 * one place that puts it into words: the pill and the main window both
 * draw from it, so neither can say something the other does not.
 *
 * Nothing here reads live state, so a result that arrives from anywhere
 * (today `dictation.svelte.ts`) is shown the same way.
 */
import type { DictationFailure, Fix } from './dictation-view';
import type { EndedReason } from './platform/recorder.ts';

/** Where finished text went. */
type Destination = 'clipboard' | 'cursor';

/** Why text went out without cleanup, and where to fix that when Settings can. */
export type NotCleaned = { why: string; fix?: Fix };

/** How a take is going, or how it ended. */
export type TakeResult = (
	| { kind: 'transcribing'; cleaning: boolean }
	/** The text went out. Each optional field is something that went wrong on the way. */
	| {
			kind: 'delivered';
			to: Destination;
			/** Why paste at the cursor did not land; the text is on the clipboard instead. */
			notPasted?: string;
			/** Cleanup was asked to run, and the text went out without it. */
			notCleaned?: NotCleaned;
			/** Why the cleaned-up text that went out is not the text the recording holds. */
			cleanedNotSaved?: string;
	  }
	| { kind: 'failed'; error: DictationFailure }
) & {
	/** The microphone ended the take on its own; what it recorded is kept. */
	ended?: EndedReason;
};

/**
 * The latest take's result. `id` is the recording it made; a take that
 * failed before it made one has none.
 */
export type Outcome = TakeResult & { id?: string };

/**
 * How a result reads: `busy` is still under way, `good` needs no one's
 * attention, `warn` is worth reading and nothing is broken (the text went
 * out another way than asked, or there was nothing to transcribe), and
 * `bad` means a step failed.
 */
type Tone = 'busy' | 'good' | 'warn' | 'bad';

/** A result as a person reads it. */
export type Shown = {
	tone: Tone;
	/** A few words that fit the pill. */
	label: string;
	/** The reason, when there is one to give: one short sentence. */
	detail?: string;
	/** The reason in fewer words, for the pill alone, when `detail` is too long for it. */
	brief?: string;
	/** Where to repair the cause, when Settings can. */
	fix?: Fix;
};

/**
 * Why the microphone ended a take on its own: one short sentence for the
 * main window, and the few words the pill can hold. What reached the disk
 * stays there whatever came next, so "kept" is true even of a take that
 * then could not be finished or saved.
 */
const ENDED: Record<EndedReason, { full: string; brief: string }> = {
	deviceDisconnected: {
		full: 'The microphone was disconnected, but the audio is kept.',
		brief: 'Microphone disconnected. Audio kept.',
	},
	permissionRevoked: {
		full: 'Microphone access was turned off, but the audio is kept.',
		brief: 'Microphone access off. Audio kept.',
	},
	streamFailed: {
		full: 'The microphone stopped working, but the audio is kept.',
		brief: 'Microphone stopped. Audio kept.',
	},
	storageFailed: {
		full: 'The disk is full. Free up space and try again.',
		brief: 'Disk full. Audio kept.',
	},
};

/**
 * The recording steps the microphone's own ending explains: the reason
 * shown is that cause, and the step's message is left to the log.
 */
const ENDED_EXPLAINS: ReadonlySet<DictationFailure['name']> = new Set([
	'RecordingNotFinished',
	'RecordingNotSaved',
]);

/**
 * The message of each failure that has no cause to quote. An error must
 * carry one, and the `whispering` command prints it, so `dictation.svelte.ts`
 * takes it from here.
 */
export const CAUSELESS = {
	NoTranscriber: 'No transcription server is set.',
	NoSpeech: 'No speech heard',
} as const;

/**
 * What each failure is called, and its reason where Whispering words one.
 * Without `reason`, the reason is the cause's own message.
 */
const FAILED: {
	[Name in DictationFailure['name']]: {
		label: string;
		reason?: (
			error: Extract<DictationFailure, { name: Name }>,
		) => string | undefined;
	};
} = {
	RecordingNotStarted: {
		label: 'Could not start recording',
		// Run from a terminal, the app is no signed bundle, so macOS asks the terminal's access.
		reason: ({ message, denied }) =>
			import.meta.env.DEV && denied
				? `${message}. In development macOS counts the terminal that started the app: allow it in System Settings > Privacy & Security > Microphone, then start the app again`
				: message,
	},
	RecordingNotFinished: { label: 'Could not finish the recording' },
	RecordingNotStopped: { label: 'Could not stop the recording' },
	RecordingNotSaved: { label: 'Could not save the recording' },
	RecordingNotDeleted: { label: 'Could not discard the recording' },
	NoTranscriber: {
		label: 'Recording kept, no text',
		reason: () => CAUSELESS.NoTranscriber,
	},
	NotTranscribed: { label: 'Could not transcribe' },
	// "No speech heard" is the whole of it.
	NoSpeech: { label: CAUSELESS.NoSpeech, reason: () => undefined },
	TranscriptNotSaved: { label: 'Could not save the transcript' },
	TranscriptNotCopied: {
		label: 'Could not copy the transcript',
		reason: ({ message }) => `Saved, but not copied: ${message}`,
	},
};

/** Why `error` happened, as a person reads it; undefined when its name says it all. */
function reasonOf(error: DictationFailure): string | undefined {
	const words = FAILED[error.name] as {
		reason?: (error: DictationFailure) => string | undefined;
	};
	if (words.reason) return words.reason(error);
	return error.message;
}

/** What Settings is missing, as the label of a transcription failure. */
const MISSING = { key: 'Needs a key', model: 'Needs a model' };

/** End a reason with a full stop. */
const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

/** The words for `result`, the same on the pill and in the main window. */
export function showResult(result: TakeResult): Shown {
	const ended = result.ended && ENDED[result.ended];
	/**
	 * The one reason to show: the first of the take's `own` there is, which
	 * explains its label, else why the microphone ended it. A result says
	 * one thing; a second reason would make the banner a paragraph.
	 */
	const reason = (...own: (string | undefined)[]) => {
		const first = own.find((text) => text !== undefined);
		if (first !== undefined) return { detail: sentence(first) };
		return ended ? { detail: ended.full, brief: ended.brief } : {};
	};
	switch (result.kind) {
		case 'transcribing':
			return {
				tone: 'busy',
				label: result.cleaning ? 'Cleaning up' : 'Transcribing',
				...reason(),
			};
		case 'failed': {
			const { error } = result;
			return {
				tone:
					error.name === 'NoSpeech' || error.name === 'NoTranscriber'
						? 'warn'
						: 'bad',
				label:
					(error.name === 'NotTranscribed' &&
						error.missing &&
						MISSING[error.missing]) ||
					FAILED[error.name].label,
				...reason(
					ended && ENDED_EXPLAINS.has(error.name) ? undefined : reasonOf(error),
				),
				fix: 'fix' in error ? error.fix : undefined,
			};
		}
		case 'delivered': {
			const { notPasted, notCleaned, cleanedNotSaved } = result;
			const done = result.to === 'cursor' ? 'Pasted' : 'Copied';
			const said = reason(
				notPasted,
				notCleaned?.why,
				cleanedNotSaved && `Cleaned text not saved: ${cleanedNotSaved}`,
			);
			return {
				tone: said.detail ? 'warn' : 'good',
				label: notPasted
					? 'Copied, not pasted'
					: notCleaned
						? `${done} without cleanup`
						: done,
				...said,
				fix: notCleaned?.fix,
			};
		}
		default:
			return result satisfies never;
	}
}
