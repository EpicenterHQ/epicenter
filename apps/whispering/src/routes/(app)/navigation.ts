import FlaskConicalIcon from '@lucide/svelte/icons/flask-conical';
import HouseIcon from '@lucide/svelte/icons/house';
import ListIcon from '@lucide/svelte/icons/list';
import SettingsIcon from '@lucide/svelte/icons/settings';
import SparklesIcon from '@lucide/svelte/icons/sparkles';

export const MAIN_PAGES = [
	{ label: 'Home', href: '/', icon: HouseIcon },
	{ label: 'Recordings', href: '/recordings', icon: ListIcon },
	{ label: 'Clean up', href: '/cleanup', icon: SparklesIcon },
];

export const SETTINGS_PAGE = {
	label: 'Settings',
	href: '/settings',
	icon: SettingsIcon,
};

export const SETTINGS_SECTIONS = [
	{ label: 'Transcription', href: '/settings/transcription' },
	{ label: 'Microphone', href: '/settings/microphone' },
	{ label: 'Shortcuts', href: '/settings/shortcuts' },
	{ label: 'Output', href: '/settings/output' },
	{ label: 'Storage', href: '/settings/storage' },
];

/** Pages a release does not have: every state a take can show, drawn from made-up data. */
export const DEV_PAGES = import.meta.env.DEV
	? [{ label: 'Every state', href: '/?states', icon: FlaskConicalIcon }]
	: [];
