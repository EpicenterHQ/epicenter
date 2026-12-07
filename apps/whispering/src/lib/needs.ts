/**
 * What dictation still needs, in words. Rust names each thing missing as a
 * `Need` (`needs.rs`), worked out afresh each time it is asked, and
 * `showNeed` is the one place that puts one into words and says where it
 * is fixed: Home says each, and Settings marks the section its fix is in.
 *
 * Nothing here reads live state: a need is worded from plain data.
 */
import type { Need } from './bindings.gen.ts';
import { sectionHref } from './settings-sections.ts';
import {
	type Fix,
	MICROPHONE_SETTINGS,
	SERVER_SETTINGS,
} from './take-result.ts';

/** A need as a person reads it. */
type ShownNeed = {
	/** What is wrong and what still works. */
	problem: string;
	fix: Fix;
};

/** The words for each need. A new one in Rust does not compile here until it has its own. */
const NEEDS: Record<Need['need'], ShownNeed> = {
	shortcut: {
		problem: 'The shortcut is off.',
		fix: { label: 'Change it', href: sectionHref('shortcuts') },
	},
	microphone: {
		problem:
			'macOS has not allowed Whispering the microphone, so nothing can be recorded.',
		fix: MICROPHONE_SETTINGS,
	},
	model: {
		problem:
			'There is no transcription model on this computer. Recordings are kept, without text.',
		fix: SERVER_SETTINGS,
	},
	server: {
		problem:
			'No transcription server is set. Recordings are kept, without text.',
		fix: SERVER_SETTINGS,
	},
	accessibility: {
		problem:
			'Paste at the cursor is off: macOS has not allowed it. Text goes to your clipboard instead.',
		fix: { label: 'Allow it', href: sectionHref('output') },
	},
};

/** The words for `need`. The shortcut's are followed by the system's own reason. */
export function showNeed(need: Need): ShownNeed {
	const words = NEEDS[need.need];
	return need.need === 'shortcut'
		? { ...words, problem: `${words.problem} ${need.reason}` }
		: words;
}
