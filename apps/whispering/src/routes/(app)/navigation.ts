import HouseIcon from '@lucide/svelte/icons/house';
import ListIcon from '@lucide/svelte/icons/list';
import SettingsIcon from '@lucide/svelte/icons/settings';

export const MAIN_PAGES = [
	{ label: 'Home', href: '/', icon: HouseIcon },
	{ label: 'Recordings', href: '/recordings', icon: ListIcon },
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
	{ label: 'Clean up', href: '/settings/cleanup' },
	{ label: 'Storage', href: '/settings/storage' },
];
