/** The pill and main window use the same words for progress, outcomes and failed presses. */
import type {
	Ended,
	Listed_Serialize as Listed,
	NotRecorded,
	NotRecordedName,
	Problem,
	Progress,
	Step_Serialize,
} from './bindings.gen.ts';
import { sectionHref } from './settings-sections.ts';

/** Where a person goes to fix something: a link in the window. */
export type Fix = { label: string; href: string };

/** Where transcription is set up: the fix for a recording it could not be made for. */
export const SERVER_SETTINGS: Fix = {
	label: 'Set up transcription',
	href: sectionHref('dictation'),
};

/** A retry replaces both the edited text and any words saved before cleanup. */
export function hasTranscript(item: Listed) {
	return !!(
		item.text ||
		(item.note && !isBusy(item.note) && item.note.original)
	);
}

export type Status = Step_Serialize['status'];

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
 * Why the microphone ended a recording on its own, in the few words the
 * pill can hold. What reached the disk stays there whatever came next, so
 * "kept" is true even of a recording that then could not be finished or
 * saved.
 */
const ENDED: Record<Ended, string> = {
	MicrophoneDisconnected: 'Microphone disconnected. Audio kept.',
	MicrophoneAccessOff: 'Microphone access off. Audio kept.',
	MicrophoneStopped: 'Microphone stopped. Audio kept.',
	DiskFull: 'Disk full. Audio kept.',
};

/** What each status is called, when its problem does not name it better. */
const STATUS: Record<Status, string> = {
	transcribing: 'Transcribing',
	cleaning: 'Cleaning up',
	pasted: 'Paste sent',
	copied: 'Copied',
	transcribed: 'Transcribed',
	kept: 'Recording kept, no text',
	failed: 'Could not transcribe',
};

/**
 * What each problem adds to its status: its own name for the recording
 * (`after` follows the status's instead), the reason in our words, for
 * when the recording gives none of its own, and the fix. A new status or
 * problem in Rust does not compile here until it has its own. Every pair
 * of the two has words, the ones the worker never writes too.
 */
const PROBLEM: Record<
	Problem,
	{ label?: string; after?: string; detail?: string; fix?: Fix }
> = {
	MicrophoneDisconnected: { detail: ENDED.MicrophoneDisconnected },
	MicrophoneAccessOff: { detail: ENDED.MicrophoneAccessOff },
	MicrophoneStopped: { detail: ENDED.MicrophoneStopped },
	DiskFull: { detail: ENDED.DiskFull },
	NotCleaned: { after: ' without cleanup' },
	NotPasted: { label: 'Copied to clipboard' },
	NoSpeech: { label: 'No speech heard' },
	NoTranscriber: {
		detail: 'No transcription server is set.',
		fix: SERVER_SETTINGS,
	},
	NotTranscribed: {},
	NoKey: { label: 'Needs a key', fix: SERVER_SETTINGS },
	NoModel: { label: 'Needs a model', fix: SERVER_SETTINGS },
	NotCopied: { label: 'Saved, not copied' },
};

/** What each failure that made no recording is called. Its reason is the error's own message. */
const UNRECORDED: Record<NotRecordedName, string> = {
	NoMicrophone: 'Could not start recording',
	NotStarted: 'Could not start recording',
	NotSaved: 'Could not save the recording',
};

/**
 * Where another microphone is chosen, for a press no microphone would
 * record, and where access the system refused is allowed again. A chosen
 * one that is unplugged is no failure: the system default records
 * instead.
 */
export const MICROPHONE_SETTINGS: Fix = {
	label: 'Open settings',
	href: sectionHref('microphone'),
};

/** End a reason with a full stop. */
const sentence = (text: string | undefined) =>
	text && (/[.!?]$/.test(text) ? text : `${text}.`);

/** Whether the worker still has the recording: its result is yet to come. */
export const isBusy = (step: Step_Serialize | null): step is Progress =>
	step?.status === 'transcribing' || step?.status === 'cleaning';

/**
 * The words for `recording`, the same on the pill and in the main window.
 * The tone comes from the status and whether there is a problem: a failed
 * step is bad, a kept recording or a problem is worth reading, and text
 * that went out with no problem is good. The reason is the recording's own
 * `reason`, the cause's message, else ours for its problem.
 */
export function showResult(recording: Step_Serialize): Shown {
	if (isBusy(recording))
		return { tone: 'busy', label: STATUS[recording.status] };
	const { status, problem, reason } = recording;
	const words = problem ? PROBLEM[problem] : {};
	const tone: Tone =
		status === 'failed'
			? 'bad'
			: status === 'kept' || problem
				? 'warn'
				: 'good';
	const detail = sentence(reason) ?? words.detail;
	return {
		tone,
		label:
			tone === 'good' && detail && status === 'copied'
				? 'Copied to clipboard'
				: tone === 'good' && detail && status === 'transcribed'
					? 'Saved to History'
					: (words.label ?? STATUS[status] + (words.after ?? '')),
		...(detail ? { detail } : {}),
		...(words.fix ? { fix: words.fix } : {}),
	};
}

/** Without text, explain the failure or show what remains available. */
export function showUntranscribed({
	note,
	audio,
	text,
}: Listed): Shown | undefined {
	// A retry keeps the previous words in History but shows progress in their place.
	if (text && !isBusy(note)) return;
	const shown = note && showResult(note);
	if (shown && shown.tone !== 'good') return shown;
	return {
		tone: 'bad',
		label: audio ? 'No transcript' : 'No transcript and no audio',
	};
}

/**
 * The words for a press that made no recording. When the microphone ended
 * a recording, that explains a recording that could not be saved, and the
 * step's own message is left out.
 */
export function showFailure(failure: NotRecorded): Shown {
	const cut = failure.ended && ENDED[failure.ended];
	const detail = cut || sentence(failure.message);
	const fix = failure.name === 'NoMicrophone' ? MICROPHONE_SETTINGS : undefined;
	return {
		tone: 'bad',
		label: UNRECORDED[failure.name],
		...(detail ? { detail } : {}),
		...(fix ? { fix } : {}),
	};
}
