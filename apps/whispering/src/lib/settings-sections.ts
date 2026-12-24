/**
 * The sections of Settings, in the order the page shows them. Settings is
 * one page, and each section is an anchor on it (`/settings#microphone`):
 * the page's own list, the palette and every fix link name a section by
 * its id here, so a link to a section that does not exist does not compile.
 */
export const SETTINGS_SECTIONS = [
	{ id: 'dictation', label: 'Dictation' },
	{ id: 'dictionary', label: 'Dictionary' },
	{ id: 'account', label: 'Epicenter account' },
	{ id: 'microphone', label: 'Microphone' },
	{ id: 'shortcuts', label: 'Shortcuts' },
	{ id: 'output', label: 'Output' },
	{ id: 'storage', label: 'Storage' },
	{ id: 'general', label: 'General' },
] as const;

export type SectionId = (typeof SETTINGS_SECTIONS)[number]['id'];

/** The address of the section `id`. */
export const sectionHref = (id: SectionId) => `/settings#${id}`;
