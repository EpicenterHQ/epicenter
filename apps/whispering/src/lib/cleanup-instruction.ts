/**
 * Pure rules: the switches and the style on Home's Clean up card. The
 * instruction text is the only setting. A switch is on exactly when its
 * sentence is a line of the text, and a click adds or removes that one
 * line, so every line the person wrote stays where it is.
 *
 * The sentences the built-in instruction has are its own bullet lines
 * (`DEFAULT_PROMPT` in `cleanup.rs`), word for word; the test fails when
 * the two drift.
 */

/** Each switch and the one sentence it owns. */
export const SWITCHES = [
	{
		label: 'Fix punctuation and capitals',
		sentence: 'Fix punctuation, capitals and words the speech model got wrong.',
	},
	{
		label: 'Remove filler words',
		sentence: 'Remove filler words (um, uh, you know) and false starts.',
	},
	{
		label: 'Apply my corrections',
		sentence:
			'When the speaker corrects themselves ("actually", "no wait", "scratch that", "I mean"), keep only the correction.',
	},
	{
		label: 'Write numbers and dates as digits',
		sentence:
			'Write numbers, times and dates the way they are usually written ("2:30", "the 12th").',
	},
	{
		label: 'Turn spoken lists into bullets',
		sentence: 'Turn spoken lists into bullet points.',
	},
] as const;

/** Each style and its one sentence; the text holds at most one of them. */
export const STYLES = [
	{ label: 'As I said it', sentence: "Keep the speaker's own words and tone." },
	{
		label: 'Tidy',
		sentence:
			"Tighten wordy sentences, but keep the speaker's meaning and voice.",
	},
	{
		label: 'Formal',
		sentence:
			"Rewrite it in a clear, professional tone, keeping the speaker's meaning.",
	},
] as const;

/** A line as a sentence is compared to it: without its bullet marker and the space around it. */
function bare(line: string): string {
	return line.trim().replace(/^[-*]\s+/, '');
}

/** Whether `sentence` is a line of `text`, bulleted or not. */
export function hasLine(text: string, sentence: string): boolean {
	return text.split('\n').some((line) => bare(line) === sentence);
}

/**
 * `text` with `sentence` as a line (`on`) or without it. Adding appends
 * one bullet; removing takes out that line alone. A text that already
 * agrees comes back as it is.
 */
export function setLine(text: string, sentence: string, on: boolean): string {
	if (hasLine(text, sentence) === on) return text;
	if (on) {
		const kept = text.trimEnd();
		return `${kept}${kept ? '\n' : ''}- ${sentence}\n`;
	}
	return text
		.split('\n')
		.filter((line) => bare(line) !== sentence)
		.join('\n');
}

/** `text` with the other styles' lines removed and `sentence`, one of `STYLES`, as a line. */
export function chooseStyle(text: string, sentence: string): string {
	const withoutOthers = STYLES.filter(
		(style) => style.sentence !== sentence,
	).reduce((text, style) => setLine(text, style.sentence, false), text);
	return setLine(withoutOthers, sentence, true);
}
