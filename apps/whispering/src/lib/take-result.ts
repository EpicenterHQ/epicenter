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
	/** Where to repair the cause, when Settings can. */
	fix?: Fix;
};

/**
 * Why the microphone ended a take on its own, in the few words the pill
 * can hold. What reached the disk stays there whatever came next, so
 * "kept" is true even of a take that then could not be finished or saved.
 */
const ENDED: Record<EndedReason, string> = {
	deviceDisconnected: 'Microphone disconnected. Audio kept.',
	permissionRevoked: 'Microphone access off. Audio kept.',
	streamFailed: 'Microphone stopped. Audio kept.',
	storageFailed: 'Disk full. Audio kept.',
};

/** What each failure is called. Its reason is the error's own message. */
const FAILED: Record<DictationFailure['name'], string> = {
	RecordingNotStarted: 'Could not start recording',
	RecordingNotFinished: 'Could not finish the recording',
	RecordingNotStopped: 'Could not stop the recording',
	RecordingNotSaved: 'Could not save the recording',
	RecordingNotDeleted: 'Could not discard the recording',
	NoTranscriber: 'Recording kept, no text',
	NotTranscribed: 'Could not transcribe',
	NoSpeech: 'No speech heard',
	TranscriptNotSaved: 'Could not save the transcript',
	TranscriptNotCopied: 'Saved, not copied',
};

/** What Settings is missing, as the label of a transcription failure. */
const MISSING = { key: 'Needs a key', model: 'Needs a model' };

/** End a reason with a full stop. */
const sentence = (text: string | undefined) =>
	text && (/[.!?]$/.test(text) ? text : `${text}.`);

/**
 * The words for `result`, the same on the pill and in the main window. It
 * gives one reason: the take's own, which explains its label, else why the
 * microphone ended it.
 */
export function showResult(result: TakeResult): Shown {
	const ended = result.ended && ENDED[result.ended];
	switch (result.kind) {
		case 'transcribing':
			return {
				tone: 'busy',
				label: result.cleaning ? 'Cleaning up' : 'Transcribing',
				detail: ended,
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
					FAILED[error.name],
				detail:
					// "No speech heard" is the whole of it. When the microphone ended a
					// take, that explains a recording that could not be finished or
					// saved, and the step's own message is left to the log.
					error.name === 'NoSpeech' ||
					(ended &&
						(error.name === 'RecordingNotFinished' ||
							error.name === 'RecordingNotSaved'))
						? ended
						: sentence(error.message),
				fix: 'fix' in error ? error.fix : undefined,
			};
		}
		case 'delivered': {
			const { notPasted, notCleaned, cleanedNotSaved } = result;
			const done = result.to === 'cursor' ? 'Pasted' : 'Copied';
			const detail =
				sentence(notPasted ?? notCleaned?.why ?? cleanedNotSaved) ?? ended;
			return {
				tone: detail ? 'warn' : 'good',
				label: notPasted
					? 'Copied, not pasted'
					: notCleaned
						? `${done} without cleanup`
						: cleanedNotSaved
							? `${done}, cleanup not saved`
							: done,
				detail,
				fix: notCleaned?.fix,
			};
		}
		default:
			return result satisfies never;
	}
}
