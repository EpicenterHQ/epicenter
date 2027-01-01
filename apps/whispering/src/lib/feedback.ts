import { toast } from 'svelte-sonner';
import { messageOf } from 'wellcrafted/error';
import { mutation, runMutation } from 'wellcrafted/query';
import { Err } from 'wellcrafted/result';

import { copyCommands } from './actions.ts';
import {
	commands,
	type Folder,
	type Listed_Serialize as Listed,
	type Settings_Serialize,
} from './bindings.gen.ts';
import { app, queryClient } from './queries.ts';
import { recordings } from './recordings.ts';
import { isMac } from './shortcut.ts';

export async function openFolder(folder: Folder) {
	const { error } = await commands
		.filesReveal(folder)
		.catch((cause) => Err(messageOf(cause)));
	toastOnError(error, 'Could not open the folder');
}

export function revealRecording(item: Listed) {
	return {
		id: `reveal:${item.id}`,
		label: !recordings.desktop
			? 'Download audio'
			: isMac()
				? 'Show in Finder'
				: 'Show in folder',
		run: async () => {
			const { error } = await recordings.reveal(item.id);
			toastOnError(error, 'Could not show the recording');
		},
	};
}

/** Report a failed request. A recording's own outcome stays on its row. */
export function toastOnError(
	error: string | { message: string } | null,
	title: string,
) {
	if (error !== null) toast.error(title, { description: messageOf(error) });
}

/** An empty key means Forget. Keep credentials out of the settings mutation. */
export async function setServerKey(baseUrl: string, key: string) {
	const { error } = await runMutation(queryClient, mutation(app.keys.set), {
		baseUrl,
		key,
	});
	toastOnError(
		error,
		key ? 'Could not save the API key' : 'Could not remove the API key',
	);
	return error === null;
}

/** Only continue with dependent work (retention, refresh) after a successful write. */
export async function saveSettings(
	change: Partial<Settings_Serialize>,
	title = 'Could not save the setting',
) {
	const { error } = await runMutation(
		queryClient,
		mutation(app.settings.update),
		change,
	);
	toastOnError(error, title);
	return error === null;
}

/** Copy saved words on request. Rust handles delivery at the end of dictation. */
export async function copyText(text: string, what: string) {
	try {
		await navigator.clipboard.writeText(text);
		toast.success(`${what} copied`);
	} catch (error) {
		toast.error('Could not copy', { description: messageOf(error) });
	}
}

export const copies = copyCommands(copyText, async () => {
	const { error } = await recordings.copyLatest();
	if (error !== null)
		return toastOnError(error, 'Could not copy the latest transcript');
	toast.success('Copied');
});
