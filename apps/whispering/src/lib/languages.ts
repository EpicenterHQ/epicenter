/**
 * The languages a person can say they dictate in, each with the two-letter
 * code a Whisper model and an OpenAI-compatible server take. An empty code
 * leaves the language to be detected, which is right for someone who
 * switches languages and can guess wrong on a recording of a few words.
 */
export const LANGUAGES = [
	{ value: '', label: 'Detect it' },
	{ value: 'ar', label: 'Arabic' },
	{ value: 'zh', label: 'Chinese' },
	{ value: 'cs', label: 'Czech' },
	{ value: 'da', label: 'Danish' },
	{ value: 'nl', label: 'Dutch' },
	{ value: 'en', label: 'English' },
	{ value: 'fi', label: 'Finnish' },
	{ value: 'fr', label: 'French' },
	{ value: 'de', label: 'German' },
	{ value: 'el', label: 'Greek' },
	{ value: 'he', label: 'Hebrew' },
	{ value: 'hi', label: 'Hindi' },
	{ value: 'hu', label: 'Hungarian' },
	{ value: 'id', label: 'Indonesian' },
	{ value: 'it', label: 'Italian' },
	{ value: 'ja', label: 'Japanese' },
	{ value: 'ko', label: 'Korean' },
	{ value: 'no', label: 'Norwegian' },
	{ value: 'pl', label: 'Polish' },
	{ value: 'pt', label: 'Portuguese' },
	{ value: 'ro', label: 'Romanian' },
	{ value: 'ru', label: 'Russian' },
	{ value: 'es', label: 'Spanish' },
	{ value: 'sv', label: 'Swedish' },
	{ value: 'th', label: 'Thai' },
	{ value: 'tr', label: 'Turkish' },
	{ value: 'uk', label: 'Ukrainian' },
	{ value: 'vi', label: 'Vietnamese' },
];
