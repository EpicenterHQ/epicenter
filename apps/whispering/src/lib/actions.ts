/**
 * What a person runs from a screen or the palette, by name alone and with
 * no input: the window actions. The palette lists exactly these, and
 * `(app)/+layout.svelte` runs one through `perform`. The two that press the
 * microphone are Rust's (`microphone_press`), the same press the
 * `whispering` command and the shortcuts make.
 */
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { defineErrors, extractErrorMessage } from 'wellcrafted/error';
import { runQuery } from 'wellcrafted/query';
import { Ok, tryAsync } from 'wellcrafted/result';
import { commands } from './platform/bindings.gen.ts';
import { queryClient, recordingsQueries } from './queries';

const CopyLatestError = defineErrors({
	/** The recordings could not be listed. */
	RecordingsNotRead: ({ cause }: { cause: unknown }) => ({
		message: extractErrorMessage(cause),
	}),
	/** There is no recording yet, or the latest one has no text. */
	NothingToCopy: ({ why }: { why: string }) => ({ message: why }),
	/** The clipboard refused the text. */
	TranscriptNotCopied: ({ cause }: { cause: unknown }) => ({
		message: extractErrorMessage(cause),
	}),
});

/** Copy the latest transcript. */
async function copyLatest() {
	const listed = await runQuery(queryClient, recordingsQueries.list());
	if (listed.error)
		return CopyLatestError.RecordingsNotRead({ cause: listed.error });
	// The list is oldest first.
	const latest = listed.data.at(-1);
	if (!latest)
		return CopyLatestError.NothingToCopy({ why: 'There is no recording yet.' });
	if (!latest.text)
		return CopyLatestError.NothingToCopy({
			why: 'The latest recording has no text.',
		});
	const copied = await tryAsync({
		try: () => writeText(latest.text),
		catch: (cause) => CopyLatestError.TranscriptNotCopied({ cause }),
	});
	if (copied.error !== null) return copied;
	return Ok({ id: latest.id });
}

export const windowActions = {
	/** Start a take, or stop the one under way. */
	'toggle-recording': () => commands.microphonePress('toggle'),
	/** Stop the take under way, or one still starting, and keep nothing. */
	'cancel-recording': () => commands.microphonePress('cancel'),
	'copy-latest': copyLatest,
};

/** A window action's name: what `perform` runs and the palette lists. */
export type WindowActionName = keyof typeof windowActions;
