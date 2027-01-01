import { toast } from 'svelte-sonner';

import { copyCommands } from './actions.ts';
import type { Listed_Serialize as Listed } from './bindings.gen.ts';
import { recordings } from './recordings.ts';
import { hasTranscript } from './result.ts';
import { isMac } from './shortcut.ts';

export function revealRecording(item: Listed) {
	const transcript = hasTranscript(item);
	return {
		id: `reveal:${transcript ? 'note' : 'audio'}:${item.id}`,
		label: !recordings.desktop
			? 'Download audio'
			: isMac()
				? 'Show in Finder'
				: 'Show in folder',
		run: async () => {
			const { error } = await recordings.reveal(item.id, transcript);
			if (error !== null)
				toast.error('Could not show the recording', { description: error });
		},
	};
}

/** Report a failed request. A recording's own outcome stays on its row. */
export function toastOnError(error: { message: string } | null, title: string) {
	if (error !== null) toast.error(title, { description: error.message });
}

/** Copy saved words on request. Rust handles delivery at the end of dictation. */
export async function copyText(text: string, what: string) {
	try {
		await navigator.clipboard.writeText(text);
		toast.success(`${what} copied`);
	} catch (error) {
		toast.error('Could not copy', { description: String(error) });
	}
}

export const copies = copyCommands(copyText, async () => {
	const { error } = await recordings.copyLatest();
	if (error)
		toast.error('Could not copy the latest transcript', { description: error });
	else toast.success('Copied');
});
