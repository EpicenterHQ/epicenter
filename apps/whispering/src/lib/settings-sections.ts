/**
 * The sections of Settings, in the order the page shows them. Settings is
 * one page, and each section is an anchor on it (`/settings#microphone`):
 * the page's own list, the palette and every fix link name a section by
 * its id here, so a link to a section that does not exist does not compile.
 */
export const SETTINGS_SECTIONS = [
	{ id: 'transcription', label: 'Transcription' },
	{ id: 'microphone', label: 'Microphone' },
	{ id: 'shortcuts', label: 'Shortcuts' },
	{ id: 'output', label: 'Output' },
	{ id: 'storage', label: 'Storage' },
	{ id: 'general', label: 'General' },
] as const;

export type SectionId = (typeof SETTINGS_SECTIONS)[number]['id'];

/** The address of the section `id`. */
export const sectionHref = (id: SectionId) => `/settings#${id}`;

/** The section an address's `hash` names (`#microphone`), when it names one. */
export const sectionOf = (hash: string) =>
	SETTINGS_SECTIONS.find((section) => `#${section.id}` === hash)?.id;

/**
 * Which section a person is reading, as an index: the last one whose top
 * has reached `line`, a distance below the top of what scrolls. `tops` are
 * the sections' tops from there, in order. Above the first section it is
 * the first, and scrolled to the end it is the last, whose top may never
 * reach the line.
 */
export function sectionInView(tops: number[], line: number, atEnd: boolean) {
	if (atEnd) return tops.length - 1;
	return Math.max(
		0,
		tops.findLastIndex((top) => top <= line),
	);
}
