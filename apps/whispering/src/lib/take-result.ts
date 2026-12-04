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
	/** The reason, in full sentences, when there is one to give. */
	detail?: string;
	/** The reason in fewer words, for the pill alone, when `detail` is too long for it. */
	brief?: string;
	/** Where to repair the cause, when Settings can. */
	fix?: Fix;
};

/**
 * Why the microphone ended a take on its own, and that what it recorded is
 * kept: in full for the main window, and in the few words the pill can hold.
 */
const ENDED: Record<EndedReason, { full: string; brief: string }> = {
	deviceDisconnected: {
		full: 'The microphone was disconnected. What it recorded up to then is kept.',
		brief: 'Microphone disconnected. Audio kept.',
	},
	permissionRevoked: {
		full: 'Microphone access was turned off. What was recorded up to then is kept.',
		brief: 'Microphone access off. Audio kept.',
	},
	streamFailed: {
		full: 'The microphone stopped working. What it recorded up to then is kept.',
		brief: 'Microphone stopped. Audio kept.',
	},
	storageFailed: {
		full: 'The disk ran out of space, so the recording stopped early. The audio up to that point is kept. Free up space before the next take.',
		brief: 'Disk full. Audio kept.',
	},
};

/** What each failure is called. */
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
	TranscriptNotCopied: 'Could not copy the transcript',
};

/** What Settings is missing, as the label of a transcription failure. */
const MISSING = { key: 'Needs a key', model: 'Needs a model' };

/** End a reason with a full stop, so another sentence can follow it. */
const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

/** Join the reasons there are into one line; undefined when there are none. */
const sentences = (...reasons: (string | undefined)[]) =>
	reasons
		.filter((reason) => reason !== undefined)
		.map(sentence)
		.join(' ') || undefined;

/** The words for `result`, the same on the pill and in the main window. */
export function showResult(result: TakeResult): Shown {
	const ended = result.ended && ENDED[result.ended];
	/** The take's own reasons, then why the microphone ended it: in full, and for the pill. */
	const reasons = (...own: (string | undefined)[]) => ({
		detail: sentences(...own, ended?.full),
		brief: ended && sentences(...own, ended.brief),
	});
	switch (result.kind) {
		case 'transcribing':
			return {
				tone: 'busy',
				label: result.cleaning ? 'Cleaning up' : 'Transcribing',
				...reasons(),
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
				// "No speech heard" is the whole of it.
				...reasons(error.name === 'NoSpeech' ? undefined : error.message),
				fix: 'fix' in error ? error.fix : undefined,
			};
		}
		case 'delivered': {
			const { notPasted, notCleaned, cleanedNotSaved } = result;
			const done = result.to === 'cursor' ? 'Pasted' : 'Copied';
			const said = reasons(
				notPasted,
				// The label says "without cleanup" unless it is busy saying "not pasted".
				notCleaned &&
					(notPasted ? `Not cleaned up: ${notCleaned.why}` : notCleaned.why),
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
